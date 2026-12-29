import { z } from "zod";
import { CATEGORIES, ENERGY_LEVELS } from "@/lib/types";

const nullableString = { type: ["string", "null"] } as const;
const nullableNumber = { type: ["number", "null"] } as const;
const nullableInteger = { type: ["integer", "null"] } as const;
const stringArray = { type: "array", items: { type: "string" } } as const;

const stringArrayZod = (maxItems = 10, maxLength = 400) => z.array(z.string().max(maxLength)).max(maxItems);

/* -------------------------------------------------------------------------- */
/* Multi-task extraction                                                       */
/* -------------------------------------------------------------------------- */

export const extractionJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["tasks"],
  properties: {
    tasks: {
      type: "array",
      minItems: 1,
      maxItems: 10,
      items: {
        type: "object",
        additionalProperties: false,
        required: [
          "title",
          "description",
          "category",
          "deadline",
          "estimatedMinutes",
          "urgency",
          "importance",
          "blockers",
          "missingInfo",
          "potentialOutcomes",
          "dependencies",
          "financial",
          "delayHasRealCost",
          "unlocksOutcomes",
          "shouldContinue",
          "confidence",
          "extractedFromText",
          "assumptions"
        ],
        properties: {
          title: { type: "string" },
          description: nullableString,
          category: { type: "string", enum: [...CATEGORIES] },
          deadline: {
            type: ["string", "null"],
            description: "ISO 8601 date or date-time (YYYY-MM-DD or full ISO) when the user gave a deadline or a relative deadline that can be resolved from the supplied current date. Otherwise null."
          },
          estimatedMinutes: nullableInteger,
          urgency: { type: ["integer", "null"], minimum: 1, maximum: 5 },
          importance: { type: ["integer", "null"], minimum: 1, maximum: 5 },
          blockers: stringArray,
          missingInfo: stringArray,
          potentialOutcomes: stringArray,
          dependencies: stringArray,
          financial: {
            type: "object",
            additionalProperties: false,
            required: [
              "hasFinancialComponent",
              "confirmedPenaltyMajor",
              "potentialLossMajor",
              "potentialBenefitMajor",
              "confirmedBenefitMajor",
              "completionCostMajor",
              "note"
            ],
            properties: {
              hasFinancialComponent: { type: "boolean" },
              confirmedPenaltyMajor: nullableNumber,
              potentialLossMajor: nullableNumber,
              potentialBenefitMajor: nullableNumber,
              confirmedBenefitMajor: nullableNumber,
              completionCostMajor: nullableNumber,
              note: nullableString
            }
          },
          delayHasRealCost: { type: "string", enum: ["yes", "no", "unknown"] },
          unlocksOutcomes: { type: ["boolean", "null"] },
          shouldContinue: { type: "string", enum: ["continue", "reconsider", "abandon"] },
          confidence: { type: "number", minimum: 0, maximum: 1 },
          extractedFromText: { type: "string" },
          assumptions: stringArray
        }
      }
    }
  }
} as const;

export const extractedTaskSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(3000).nullable(),
  category: z.enum(CATEGORIES),
  deadline: z.string().max(64).nullable(),
  estimatedMinutes: z.number().int().min(0).max(100_000).nullable(),
  urgency: z.number().int().min(1).max(5).nullable(),
  importance: z.number().int().min(1).max(5).nullable(),
  blockers: stringArrayZod(10, 300),
  missingInfo: stringArrayZod(10, 300),
  potentialOutcomes: stringArrayZod(10, 300),
  dependencies: stringArrayZod(10, 300),
  financial: z.object({
    hasFinancialComponent: z.boolean(),
    confirmedPenaltyMajor: z.number().min(0).nullable(),
    potentialLossMajor: z.number().min(0).nullable(),
    potentialBenefitMajor: z.number().min(0).nullable(),
    confirmedBenefitMajor: z.number().min(0).nullable(),
    completionCostMajor: z.number().min(0).nullable(),
    note: z.string().max(600).nullable()
  }),
  delayHasRealCost: z.enum(["yes", "no", "unknown"]),
  unlocksOutcomes: z.boolean().nullable(),
  shouldContinue: z.enum(["continue", "reconsider", "abandon"]),
  confidence: z.number().min(0).max(1),
  extractedFromText: z.string().max(600),
  assumptions: stringArrayZod(10, 300)
});

export const extractionResponseSchema = z.object({
  tasks: z.array(extractedTaskSchema).min(1).max(10)
});

export type ExtractedTask = z.infer<typeof extractedTaskSchema>;

/* -------------------------------------------------------------------------- */
/* Task analysis (LLM assistance)                                             */
/* -------------------------------------------------------------------------- */

export const analysisJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: [
    "category",
    "urgency",
    "importance",
    "timeSensitivity",
    "actionability",
    "delayHasCost",
    "unlocksOutcomes",
    "shouldContinue",
    "summary",
    "blockers",
    "missingInfo",
    "dependencies",
    "potentialOutcomes",
    "suggestedLossProbability",
    "suggestedSuccessProbability",
    "assumptions"
  ],
  properties: {
    category: { type: "string", enum: [...CATEGORIES] },
    urgency: { type: "integer", minimum: 1, maximum: 5 },
    importance: { type: "integer", minimum: 1, maximum: 5 },
    timeSensitivity: { type: "integer", minimum: 1, maximum: 5 },
    actionability: { type: "integer", minimum: 1, maximum: 5 },
    delayHasCost: { type: "boolean" },
    unlocksOutcomes: { type: "boolean" },
    shouldContinue: { type: "string", enum: ["continue", "reconsider", "abandon"] },
    summary: { type: "string" },
    blockers: stringArray,
    missingInfo: stringArray,
    dependencies: stringArray,
    potentialOutcomes: stringArray,
    suggestedLossProbability: nullableNumber,
    suggestedSuccessProbability: nullableNumber,
    assumptions: stringArray
  }
} as const;

export const analysisResponseSchema = z.object({
  category: z.enum(CATEGORIES),
  urgency: z.number().int().min(1).max(5),
  importance: z.number().int().min(1).max(5),
  timeSensitivity: z.number().int().min(1).max(5),
  actionability: z.number().int().min(1).max(5),
  delayHasCost: z.boolean(),
  unlocksOutcomes: z.boolean(),
  shouldContinue: z.enum(["continue", "reconsider", "abandon"]),
  summary: z.string().max(1500),
  blockers: stringArrayZod(10, 300),
  missingInfo: stringArrayZod(10, 300),
  dependencies: stringArrayZod(10, 300),
  potentialOutcomes: stringArrayZod(10, 300),
  suggestedLossProbability: z.number().min(0).max(1).nullable(),
  suggestedSuccessProbability: z.number().min(0).max(1).nullable(),
  assumptions: stringArrayZod(10, 300)
});

export type LlmTaskAnalysis = z.infer<typeof analysisResponseSchema>;

/* -------------------------------------------------------------------------- */
/* Action plan                                                                */
/* -------------------------------------------------------------------------- */

export const planJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "firstAction", "totalMinutes", "steps"],
  properties: {
    summary: { type: "string" },
    firstAction: { type: "string" },
    totalMinutes: { type: "integer", minimum: 1, maximum: 100000 },
    steps: {
      type: "array",
      minItems: 2,
      maxItems: 12,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["title", "detail", "minutes"],
        properties: {
          title: { type: "string" },
          detail: { type: "string" },
          minutes: { type: "integer", minimum: 1, maximum: 600 }
        }
      }
    }
  }
} as const;

export const planResponseSchema = z.object({
  summary: z.string().min(1).max(1000),
  firstAction: z.string().min(1).max(500),
  totalMinutes: z.number().int().min(1).max(100_000),
  steps: z
    .array(
      z.object({
        title: z.string().min(1).max(200),
        detail: z.string().max(1000),
        minutes: z.number().int().min(1).max(600)
      })
    )
    .min(2)
    .max(12)
});

export interface PlanStep {
  title: string;
  detail: string;
  minutes: number;
  done?: boolean;
}

export type LlmPlan = z.infer<typeof planResponseSchema>;

/* -------------------------------------------------------------------------- */
/* First deliverable                                                          */
/* -------------------------------------------------------------------------- */

export const deliverableJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["title", "content"],
  properties: {
    title: { type: "string" },
    content: { type: "string" }
  }
} as const;

export const deliverableResponseSchema = z.object({
  title: z.string().min(1).max(200),
  content: z.string().min(1).max(30_000)
});

/* -------------------------------------------------------------------------- */
/* Narration                                                                  */
/* -------------------------------------------------------------------------- */

export const narrationJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["narration"],
  properties: { narration: { type: "string" } }
} as const;

export const narrationResponseSchema = z.object({
  narration: z.string().min(1).max(4000)
});

export const CATEGORY_DESCRIPTIONS: Record<string, string> = {
  everyday_life: "Routine personal chores and errands without a more specific category",
  finance_bills: "Bills, payments, invoices, taxes, subscriptions, banking, fines",
  health_fitness: "Exercise, medication, doctor visits, sleep, diet, wellbeing",
  study_learning: "Assignments, exams, courses, reading, practice, skill study",
  career: "Job applications, interviews, resumes, career planning, professional networking",
  relationships: "Family, friends, partners, social calls and messages",
  home: "Cleaning, repairs, maintenance, shopping for the home, household admin",
  business_professional: "Clients, projects, sales follow-ups, business operations, colleagues",
  other: "Anything that does not fit the other categories"
};

export const ENERGY_DESCRIPTIONS: Record<string, string> = Object.fromEntries(
  ENERGY_LEVELS.map((level) => [level, level])
);
