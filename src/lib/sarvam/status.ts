import { z } from "zod";
import { AppError } from "@/lib/errors";
import { getServiceAvailability, requireService, type ServiceAvailability } from "@/lib/sarvam/config";
import type { SarvamService } from "@/lib/sarvam/config";

export interface SarvamStatus {
  apiKeyConfigured: boolean;
  baseUrl: string;
  services: ServiceAvailability[];
}

const SERVICE_ORDER: SarvamService[] = ["llm", "prism", "speech", "documentAi", "tts"];

export function getSarvamStatus(): SarvamStatus {
  const services = SERVICE_ORDER.map((service) => getServiceAvailability(service));
  return {
    apiKeyConfigured: services.some((s) => s.apiKeyPresent),
    baseUrl: (process.env.SARVAM_BASE_URL ?? "https://api.sarvam.ai").trim().replace(/\/+$/, ""),
    services
  };
}

export function configurationRequiredMessage(service: SarvamService): string {
  const availability = getServiceAvailability(service);
  if (availability.status === "disabled") {
    return `${availability.label} is disabled by ${availability.flagName}=false.`;
  }
  return `${availability.label} requires configuration: set SARVAM_API_KEY in .env and restart the server.`;
}

/** Small helper used by routes that validate a Sarvam JSON payload inline. */
export function validateSarvamPayload<T>(schema: z.ZodType<T>, raw: unknown, label: string): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError(502, "SARVAM_INVALID_RESPONSE", `${label} returned an unexpected response shape.`, {
      details: parsed.error.issues.slice(0, 5)
    });
  }
  return parsed.data;
}

export { requireService };
