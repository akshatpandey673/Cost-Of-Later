import { z } from "zod";
import { AppError } from "@/lib/errors";
import { sarvamRequest } from "@/lib/sarvam/client";
import { requireService } from "@/lib/sarvam/config";

/**
 * Sarvam Document AI (Sarvam Vision) Extract API.
 *   1. POST /doc-ai/v1/job/extract   (multipart: file, schema, language, output_format=json)
 *   2. GET  /doc-ai/v1/job/{id}/status   (poll until terminal)
 *   3. GET  /doc-ai/v1/job/{id}/results?format=json
 * Auth: api-subscription-key header (handled by sarvamRequest).
 */

export const DOCUMENT_EXTRACTION_SCHEMA = {
  type: "object",
  properties: {
    document_type: {
      type: "string",
      description: "Short document type, for example electricity bill, invoice, notice, receipt, statement, letter or other"
    },
    issuer: {
      type: "string",
      description: "Name of the organisation or person that issued the document"
    },
    reference_number: {
      type: "string",
      description: "Bill, invoice, notice or account reference number"
    },
    amount_due: {
      type: "number",
      description: "Total amount due or payable in major currency units, only if printed on the document"
    },
    currency: {
      type: "string",
      description: "Three-letter ISO currency code such as INR or USD, only if printed"
    },
    issue_date: {
      type: "string",
      description: "Document issue date formatted as YYYY-MM-DD"
    },
    due_date: {
      type: "string",
      description: "Payment or response due date formatted as YYYY-MM-DD"
    },
    late_fee: {
      type: "number",
      description: "Late fee or penalty amount in major currency units, only if explicitly printed"
    },
    penalty_terms: {
      type: "string",
      description: "Late fee or penalty terms printed on the document, verbatim or close paraphrase"
    },
    action_required: {
      type: "string",
      description: "What the recipient must do, in one sentence"
    },
    key_details: {
      type: "array",
      items: { type: "string" },
      description: "Important facts, dates, amounts and reference numbers from the document"
    },
    summary: {
      type: "string",
      description: "Two sentence plain-language summary of the document"
    }
  }
} as const;

const jobCreatedSchema = z
  .object({
    job_id: z.string().min(1),
    status: z.string().min(1),
    run_id: z.string().optional()
  })
  .passthrough();

const jobStatusSchema = z
  .object({
    status: z.string().min(1)
  })
  .passthrough();

const resultsSchema = z
  .object({
    type: z.string().optional(),
    status: z.string().optional(),
    result: z.record(z.string(), z.unknown()),
    annotations: z.record(z.string(), z.unknown()).optional()
  })
  .passthrough();

const TERMINAL_STATUSES = new Set(["completed", "partially_completed", "failed", "rejected"]);

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface DocumentFieldConfidence {
  confidence?: number;
  sources?: unknown[];
}

export interface DocumentExtraction {
  documentType: string | null;
  issuer: string | null;
  referenceNumber: string | null;
  amountDueMajor: number | null;
  currency: string | null;
  issueDate: string | null;
  dueDate: string | null;
  lateFeeMajor: number | null;
  penaltyTerms: string | null;
  actionRequired: string | null;
  keyDetails: string[];
  summary: string | null;
  fieldConfidence: Record<string, number>;
  overallConfidence: number | null;
}

function textOrNull(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed ? trimmed : null;
  }
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function numberOrNull(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const cleaned = value.replace(/[^0-9.\-]/g, "");
    if (!cleaned) return null;
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function dateOrNull(value: unknown): string | null {
  const text = textOrNull(value);
  if (!text) return null;
  const match = text.match(/\d{4}-\d{2}-\d{2}/);
  if (match) {
    const date = new Date(`${match[0]}T00:00:00.000Z`);
    return Number.isNaN(date.getTime()) ? null : match[0];
  }
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString().slice(0, 10);
}

export function normalizeDocumentExtraction(result: Record<string, unknown>, annotations?: Record<string, unknown>): DocumentExtraction {
  const fieldConfidence: Record<string, number> = {};
  if (annotations) {
    for (const [key, value] of Object.entries(annotations)) {
      if (value && typeof value === "object") {
        const confidence = (value as Record<string, unknown>).confidence;
        if (typeof confidence === "number" && Number.isFinite(confidence)) fieldConfidence[key] = confidence;
      }
    }
  }

  const details = Array.isArray(result.key_details)
    ? result.key_details.map((item) => textOrNull(item)).filter((item): item is string => Boolean(item))
    : [];

  const extracted: DocumentExtraction = {
    documentType: textOrNull(result.document_type),
    issuer: textOrNull(result.issuer),
    referenceNumber: textOrNull(result.reference_number),
    amountDueMajor: numberOrNull(result.amount_due),
    currency: textOrNull(result.currency),
    issueDate: dateOrNull(result.issue_date),
    dueDate: dateOrNull(result.due_date),
    lateFeeMajor: numberOrNull(result.late_fee),
    penaltyTerms: textOrNull(result.penalty_terms),
    actionRequired: textOrNull(result.action_required),
    keyDetails: details,
    summary: textOrNull(result.summary),
    fieldConfidence,
    overallConfidence: null
  };

  const presentValues: number[] = [];
  for (const [key, value] of Object.entries(result)) {
    const hasValue = Array.isArray(value) ? value.length > 0 : value !== null && value !== undefined && value !== "";
    if (hasValue && typeof fieldConfidence[key] === "number") presentValues.push(fieldConfidence[key]);
  }
  if (presentValues.length > 0) {
    extracted.overallConfidence = Math.round((presentValues.reduce((a, b) => a + b, 0) / presentValues.length) * 1000) / 1000;
  }
  return extracted;
}

export interface ExtractDocumentInput {
  data: Uint8Array;
  filename: string;
  mimeType?: string;
  language?: string;
  now?: () => number;
}

export interface ExtractDocumentResult {
  jobId: string;
  status: string;
  fields: DocumentExtraction;
  annotations: Record<string, unknown>;
  rawResult: Record<string, unknown>;
  model: string;
  language: string;
}

export async function extractDocumentFields(input: ExtractDocumentInput): Promise<ExtractDocumentResult> {
  const config = requireService("documentAi");
  if (!input.data || input.data.byteLength === 0) {
    throw new AppError(400, "BAD_REQUEST", "Uploaded document is empty.");
  }
  const language = input.language?.trim() || config.documentLanguage;
  const now = input.now ?? (() => Date.now());
  const startedAt = now();

  const form = new FormData();
  const bytes = new Uint8Array(input.data);
  form.append("file", new Blob([bytes], { type: input.mimeType || "application/octet-stream" }), input.filename || "document.pdf");
  form.append("schema", JSON.stringify(DOCUMENT_EXTRACTION_SCHEMA));
  form.append("language", language);
  form.append("output_format", "json");
  form.append("mode", "basic");
  form.append("model", config.documentModel);

  const createdRaw = await sarvamRequest({
    service: "documentAi",
    path: "/doc-ai/v1/job/extract",
    method: "POST",
    body: form,
    headers: { "Idempotency-Key": crypto.randomUUID() }
  });
  const created = jobCreatedSchema.safeParse(createdRaw);
  if (!created.success) {
    throw new AppError(502, "SARVAM_INVALID_RESPONSE", "Document AI did not return a job_id for the extraction job.", {
      details: created.error.issues.slice(0, 5)
    });
  }
  const jobId = created.data.job_id;

  let status = created.data.status;
  while (!TERMINAL_STATUSES.has(status)) {
    if (now() - startedAt > config.docPollTimeoutMs) {
      throw new AppError(504, "SARVAM_TIMEOUT", `Document AI job ${jobId} did not finish within ${Math.round(config.docPollTimeoutMs / 1000)} seconds.`, {
        details: { jobId, lastStatus: status }
      });
    }
    await sleep(config.docPollIntervalMs);
    const statusRaw = await sarvamRequest({
      service: "documentAi",
      path: `/doc-ai/v1/job/${encodeURIComponent(jobId)}/status`,
      method: "GET"
    });
    const parsedStatus = jobStatusSchema.safeParse(statusRaw);
    if (!parsedStatus.success) {
      throw new AppError(502, "SARVAM_INVALID_RESPONSE", "Document AI status response did not include a status.", {
        details: { jobId }
      });
    }
    status = parsedStatus.data.status;
  }

  if (status === "failed" || status === "rejected") {
    throw new AppError(502, "SARVAM_API_ERROR", `Document AI could not process this document (job ${status}). Try a clearer scan or enter the details manually.`, {
      details: { jobId, status }
    });
  }

  const resultsRaw = await sarvamRequest({
    service: "documentAi",
    path: `/doc-ai/v1/job/${encodeURIComponent(jobId)}/results?format=json`,
    method: "GET"
  });
  const parsedResults = resultsSchema.safeParse(resultsRaw);
  if (!parsedResults.success) {
    throw new AppError(502, "SARVAM_INVALID_RESPONSE", "Document AI results did not contain the expected result object.", {
      details: { jobId, issues: parsedResults.error.issues.slice(0, 5) }
    });
  }

  const annotations = parsedResults.data.annotations ?? {};
  return {
    jobId,
    status,
    fields: normalizeDocumentExtraction(parsedResults.data.result, annotations),
    annotations,
    rawResult: parsedResults.data.result,
    model: config.documentModel,
    language
  };
}
