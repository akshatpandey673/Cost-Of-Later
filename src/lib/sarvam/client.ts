import { AppError } from "@/lib/errors";
import { requireService, type SarvamService } from "@/lib/sarvam/config";

export interface SarvamRequestOptions {
  service: SarvamService;
  path: string;
  method?: "GET" | "POST";
  body?: Record<string, unknown> | FormData;
  headers?: Record<string, string>;
  timeoutMs?: number;
  maxAttempts?: number;
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function retryAfterMs(response: Response): number | null {
  const header = response.headers.get("retry-after");
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = new Date(header).getTime();
  if (Number.isFinite(date)) return Math.max(0, date - Date.now());
  return null;
}

/** Extracts the most useful message from the different Sarvam error shapes. */
export function extractSarvamErrorMessage(body: unknown, fallback: string): string {
  if (typeof body === "string" && body.trim()) return body.slice(0, 500);
  if (!body || typeof body !== "object") return fallback;
  const record = body as Record<string, unknown>;
  const err = record.error;
  if (typeof err === "string") return err;
  if (err && typeof err === "object") {
    const e = err as Record<string, unknown>;
    const message = typeof e.message === "string" ? e.message : null;
    const code = typeof e.code === "string" ? e.code : null;
    if (message) return code ? `${message} (${code})` : message;
  }
  if (typeof record.detail === "string") return record.detail;
  if (typeof record.message === "string") {
    const code = typeof record.code === "string" ? record.code : null;
    return code ? `${record.message} (${code})` : record.message;
  }
  if (typeof record.title === "string") return record.title;
  return fallback;
}

function errorCodeFromBody(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const record = body as Record<string, unknown>;
  const err = record.error;
  if (err && typeof err === "object" && typeof (err as Record<string, unknown>).code === "string") {
    return (err as Record<string, unknown>).code as string;
  }
  if (typeof record.code === "string") return record.code;
  return null;
}

const RETRYABLE_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504]);

/**
 * Central Sarvam HTTP client.
 * - api-subscription-key auth header (official header from docs.sarvam.ai)
 * - bounded exponential backoff on 429, 5xx, timeouts and network errors
 * - never retries auth/validation errors or an exhausted credit balance
 * - never fabricates a response
 */
export async function sarvamRequest(options: SarvamRequestOptions): Promise<unknown> {
  const config = requireService(options.service);
  const maxAttempts = Math.min(
    config.maxAttempts,
    Math.max(1, options.maxAttempts ?? config.maxAttempts)
  );
  const url = `${config.baseUrl}${options.path.startsWith("/") ? options.path : `/${options.path}`}`;
  const timeoutMs = options.timeoutMs ?? config.timeoutMs;

  const headers: Record<string, string> = {
    "api-subscription-key": config.apiKey,
    Accept: "application/json",
    ...(options.headers ?? {})
  };

  let payload: BodyInit | undefined;
  if (options.body instanceof FormData) {
    payload = options.body;
  } else if (options.body) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(options.body);
  }

  let lastError: AppError | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response: Response;
    try {
      response = await fetch(url, {
        method: options.method ?? (options.body ? "POST" : "GET"),
        headers,
        body: payload,
        signal: controller.signal
      });
    } catch (error) {
      clearTimeout(timer);
      const aborted = error instanceof Error && error.name === "AbortError";
      lastError = new AppError(
        aborted ? 504 : 503,
        aborted ? "SARVAM_TIMEOUT" : "SARVAM_API_ERROR",
        aborted
          ? `Sarvam request to ${options.path} timed out after ${timeoutMs} ms.`
          : `Could not reach Sarvam at ${options.path}. Check network connectivity and SARVAM_BASE_URL.`,
        { retryable: true }
      );
      if (attempt < maxAttempts) {
        await sleep(config.retryBaseMs * 2 ** (attempt - 1));
        continue;
      }
      throw lastError;
    }
    clearTimeout(timer);

    let rawText = "";
    try {
      rawText = await response.text();
    } catch {
      rawText = "";
    }
    let parsed: unknown = null;
    if (rawText) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = rawText;
      }
    }

    if (response.ok) {
      if (parsed === null || typeof parsed === "string") {
        throw new AppError(502, "SARVAM_INVALID_RESPONSE", `Sarvam returned a non-JSON success response for ${options.path}.`, {
          details: { path: options.path, preview: rawText.slice(0, 300) }
        });
      }
      return parsed;
    }

    const status = response.status;
    const codeFromBody = errorCodeFromBody(parsed);
    const upstreamMessage = extractSarvamErrorMessage(parsed, `HTTP ${status}`);
    const suffix = codeFromBody && !upstreamMessage.includes(codeFromBody) ? ` (${codeFromBody})` : "";

    if (status === 402) {
      throw new AppError(502, "SARVAM_API_ERROR", `Sarvam rejected the request because the account credit balance is exhausted: ${upstreamMessage}. Retrying will not help.`, {
        details: { upstreamStatus: status, service: options.service }
      });
    }
    if (status === 401 || status === 403) {
      throw new AppError(502, "SARVAM_API_ERROR", `Sarvam authentication failed (HTTP ${status}). Check SARVAM_API_KEY and that the key has access to this product: ${upstreamMessage}${suffix}`, {
        details: { upstreamStatus: status, service: options.service }
      });
    }
    if (status === 429) {
      lastError = new AppError(503, "SARVAM_RATE_LIMITED", `Sarvam rate limit exceeded for ${options.path}: ${upstreamMessage}${suffix}`, {
        retryable: true,
        details: { upstreamStatus: status }
      });
    } else if (status === 400 || status === 413 || status === 415 || status === 422) {
      // The upstream rejected our input; retrying the same request will not help.
      throw new AppError(422, "SARVAM_API_ERROR", `Sarvam rejected the request (HTTP ${status}): ${upstreamMessage}${suffix}`, {
        details: { upstreamStatus: status, service: options.service }
      });
    } else if (RETRYABLE_STATUSES.has(status)) {
      lastError = new AppError(503, "SARVAM_API_ERROR", `Sarvam returned HTTP ${status}: ${upstreamMessage}${suffix}`, {
        retryable: true,
        details: { upstreamStatus: status }
      });
    } else {
      throw new AppError(502, "SARVAM_API_ERROR", `Sarvam returned HTTP ${status}: ${upstreamMessage}${suffix}`, {
        details: { upstreamStatus: status, service: options.service }
      });
    }

    if (attempt < maxAttempts) {
      const backoff = config.retryBaseMs * 2 ** (attempt - 1);
      const headerWait = status === 429 ? retryAfterMs(response) : null;
      const wait = Math.min(10_000, Math.max(1, headerWait ?? backoff));
      await sleep(config.retryBaseMs === 0 ? 0 : wait);
      continue;
    }
  }

  throw (
    lastError ??
    new AppError(503, "SARVAM_API_ERROR", "Sarvam request failed after bounded retries.", { retryable: true })
  );
}

/** Parses JSON returned inside an LLM message. Tolerates markdown fences but rejects anything else. */
export function parseJsonLoose(text: string): unknown {
  let candidate = text.trim();
  if (!candidate) throw new Error("Empty content");
  if (candidate.startsWith("```")) {
    candidate = candidate.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "").trim();
  }
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1));
    }
    throw new Error("Content is not valid JSON");
  }
}
