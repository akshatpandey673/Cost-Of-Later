import { vi } from "vitest";

export const FIXED_NOW = new Date("2026-01-10T09:00:00.000Z");

export function daysAfter(base: Date, days: number, hours = 0): Date {
  return new Date(base.getTime() + days * 24 * 60 * 60 * 1000 + hours * 60 * 60 * 1000);
}

export function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers }
  });
}

export type FetchHandler = (url: string, init?: RequestInit) => Response | Promise<Response>;

export function stubFetch(handler: FetchHandler) {
  const mock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => handler(String(input), init));
  vi.stubGlobal("fetch", mock);
  return mock;
}

export function parseJsonBody(init?: RequestInit): Record<string, unknown> {
  if (!init || typeof init.body !== "string") return {};
  return JSON.parse(init.body) as Record<string, unknown>;
}

export function headerFrom(init: RequestInit | undefined, name: string): string | null {
  const headers = init?.headers as Record<string, string> | undefined;
  if (!headers) return null;
  const key = Object.keys(headers).find((k) => k.toLowerCase() === name.toLowerCase());
  return key ? headers[key] : null;
}

export function authHeaders(): Record<string, string> {
  return { "api-subscription-key": "test-key" };
}

export function setSarvamKey(key = "test-key"): void {
  process.env.SARVAM_API_KEY = key;
}

export function sarvamExtractionPayload(taskOverrides: Record<string, unknown> = {}) {
  return {
    tasks: [
      {
        title: "Pay electricity bill",
        description: "Settle the electricity bill before the due date.",
        category: "finance_bills",
        deadline: "2026-01-15",
        estimatedMinutes: 10,
        urgency: 4,
        importance: 5,
        blockers: [],
        missingInfo: [],
        potentialOutcomes: ["Avoid late fee"],
        dependencies: [],
        financial: {
          hasFinancialComponent: true,
          confirmedPenaltyMajor: 200,
          potentialLossMajor: 1000,
          potentialBenefitMajor: null,
          confirmedBenefitMajor: null,
          completionCostMajor: null,
          note: "Late fee of Rs 200; Rs 1000 potential loss mentioned."
        },
        delayHasRealCost: "yes",
        unlocksOutcomes: null,
        shouldContinue: "continue",
        confidence: 0.85,
        extractedFromText: "electricity bill 200 late fee",
        assumptions: ["Amounts are in rupees."],
        ...taskOverrides
      }
    ]
  };
}

export function chatCompletion(content: string, model = "sarvam-105b") {
  return {
    id: "chatcmpl-test",
    model,
    choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
    usage: { prompt_tokens: 120, completion_tokens: 45 }
  };
}
