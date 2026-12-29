import { z } from "zod";

export type AppErrorCode =
  | "BAD_REQUEST"
  | "VALIDATION_ERROR"
  | "NOT_FOUND"
  | "CONFLICT"
  | "SARVAM_NOT_CONFIGURED"
  | "SARVAM_DISABLED"
  | "SARVAM_API_ERROR"
  | "SARVAM_RATE_LIMITED"
  | "SARVAM_INVALID_RESPONSE"
  | "SARVAM_TIMEOUT"
  | "INTERNAL_ERROR";

export class AppError extends Error {
  status: number;
  code: AppErrorCode;
  details?: unknown;
  retryable?: boolean;

  constructor(status: number, code: AppErrorCode, message: string, options?: { details?: unknown; retryable?: boolean }) {
    super(message);
    this.name = "AppError";
    this.status = status;
    this.code = code;
    this.details = options?.details;
    this.retryable = options?.retryable;
  }
}

export function badRequest(message: string, details?: unknown): AppError {
  return new AppError(400, "BAD_REQUEST", message, { details });
}

export function notFound(entity = "Resource"): AppError {
  return new AppError(404, "NOT_FOUND", `${entity} not found`);
}

export function conflict(message: string): AppError {
  return new AppError(409, "CONFLICT", message);
}

export function zodMessage(error: z.ZodError): string {
  return error.issues.map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`).join("; ");
}
