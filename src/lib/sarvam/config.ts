import { AppError } from "@/lib/errors";

export type SarvamService = "llm" | "prism" | "speech" | "documentAi" | "tts";

export const SARVAM_SERVICE_LABELS: Record<SarvamService, string> = {
  llm: "Sarvam 105B (language understanding & generation)",
  prism: "Sarvam Prism (structured decisions)",
  speech: "Saaras v4 (voice transcription)",
  documentAi: "Sarvam Document AI (document extraction)",
  tts: "Bulbul v4 Flash (spoken briefings)"
};

const FLAG_NAMES: Record<SarvamService, string> = {
  llm: "SARVAM_ENABLE_LLM",
  prism: "SARVAM_ENABLE_PRISM",
  speech: "SARVAM_ENABLE_SPEECH",
  documentAi: "SARVAM_ENABLE_DOCUMENT_AI",
  tts: "SARVAM_ENABLE_TTS"
};

function envBool(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  return !["false", "0", "off", "no"].includes(raw.trim().toLowerCase());
}

function envInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number.parseInt(raw, 10);
  return Number.isFinite(value) ? value : fallback;
}

export interface SarvamConfig {
  apiKey: string;
  baseUrl: string;
  llmModel: string;
  prismModel: string;
  speechModel: string;
  ttsModel: string;
  documentModel: string;
  ttsSpeaker: string;
  ttsLanguage: string;
  documentLanguage: string;
  timeoutMs: number;
  maxAttempts: number;
  retryBaseMs: number;
  docPollIntervalMs: number;
  docPollTimeoutMs: number;
  enabled: Record<SarvamService, boolean>;
}

export function getSarvamConfig(): SarvamConfig {
  return {
    apiKey: (process.env.SARVAM_API_KEY ?? "").trim(),
    baseUrl: (process.env.SARVAM_BASE_URL ?? "https://api.sarvam.ai").trim().replace(/\/+$/, ""),
    llmModel: process.env.SARVAM_LLM_MODEL?.trim() || "sarvam-105b",
    prismModel: process.env.SARVAM_PRISM_MODEL?.trim() || "sarvam-prism",
    speechModel: process.env.SARVAM_SPEECH_MODEL?.trim() || "saaras:v4",
    ttsModel: process.env.SARVAM_TTS_MODEL?.trim() || "bulbul:v4-flash",
    documentModel: process.env.SARVAM_DOCUMENT_MODEL?.trim() || "sarvam-vision-v1",
    ttsSpeaker: process.env.SARVAM_TTS_SPEAKER?.trim() || "shubh_enhi_ads",
    ttsLanguage: process.env.SARVAM_TTS_LANGUAGE?.trim() || "en-IN",
    documentLanguage: process.env.SARVAM_DOCUMENT_LANGUAGE?.trim() || "en-IN",
    timeoutMs: Math.max(1000, envInt("SARVAM_TIMEOUT_MS", 45_000)),
    maxAttempts: Math.min(5, Math.max(1, envInt("SARVAM_MAX_ATTEMPTS", 3))),
    retryBaseMs: Math.max(0, envInt("SARVAM_RETRY_BASE_MS", 500)),
    docPollIntervalMs: Math.max(0, envInt("SARVAM_DOC_POLL_INTERVAL_MS", 2000)),
    docPollTimeoutMs: Math.max(1000, envInt("SARVAM_DOC_POLL_TIMEOUT_MS", 90_000)),
    enabled: {
      llm: envBool("SARVAM_ENABLE_LLM", true),
      prism: envBool("SARVAM_ENABLE_PRISM", true),
      speech: envBool("SARVAM_ENABLE_SPEECH", true),
      documentAi: envBool("SARVAM_ENABLE_DOCUMENT_AI", true),
      tts: envBool("SARVAM_ENABLE_TTS", true)
    }
  };
}

export interface ServiceAvailability {
  service: SarvamService;
  label: string;
  model: string;
  flagName: string;
  flagEnabled: boolean;
  apiKeyPresent: boolean;
  available: boolean;
  status: "ready" | "not_configured" | "disabled";
  reason: string | null;
}

export function modelForService(config: SarvamConfig, service: SarvamService): string {
  switch (service) {
    case "llm":
      return config.llmModel;
    case "prism":
      return config.prismModel;
    case "speech":
      return config.speechModel;
    case "documentAi":
      return config.documentModel;
    case "tts":
      return config.ttsModel;
  }
}

export function getServiceAvailability(service: SarvamService, config: SarvamConfig = getSarvamConfig()): ServiceAvailability {
  const flagName = FLAG_NAMES[service];
  const flagEnabled = config.enabled[service];
  const apiKeyPresent = config.apiKey.length > 0;
  let status: ServiceAvailability["status"] = "ready";
  let reason: string | null = null;
  if (!flagEnabled) {
    status = "disabled";
    reason = `${flagName} is set to false.`;
  } else if (!apiKeyPresent) {
    status = "not_configured";
    reason = "SARVAM_API_KEY is not set. Add it to .env and restart the server.";
  }
  return {
    service,
    label: SARVAM_SERVICE_LABELS[service],
    model: modelForService(config, service),
    flagName,
    flagEnabled,
    apiKeyPresent,
    available: status === "ready",
    status,
    reason
  };
}

export function isServiceAvailable(service: SarvamService): boolean {
  return getServiceAvailability(service).available;
}

/**
 * Ensures a Sarvam service can be called. Throws a clear, non-fabricated error
 * when the key is missing or the feature is disabled.
 */
export function requireService(service: SarvamService): SarvamConfig {
  const config = getSarvamConfig();
  const availability = getServiceAvailability(service, config);
  if (!availability.available) {
    if (availability.status === "disabled") {
      throw new AppError(503, "SARVAM_DISABLED", `${availability.label} is disabled: ${availability.reason}`, {
        details: { service, flag: availability.flagName }
      });
    }
    throw new AppError(
      503,
      "SARVAM_NOT_CONFIGURED",
      `${availability.label} requires configuration: ${availability.reason} Manual LATER features continue to work without it.`,
      { details: { service, envVar: "SARVAM_API_KEY" } }
    );
  }
  return config;
}
