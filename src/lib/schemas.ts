import { z } from "zod";
import {
  CATEGORIES,
  COMPLETION_OUTCOMES,
  DELIVERABLE_TYPES,
  ENERGY_LEVELS,
  RECURRENCE_FREQUENCIES
} from "@/lib/types";

export const moneyMinorSchema = z
  .number()
  .int("Amount must be an integer number of minor units (paise)")
  .min(0, "Amount cannot be negative")
  .max(1_000_000_000_000, "Amount is too large");
export const probabilitySchema = z.number().min(0).max(1);
export const minutesSchema = z.number().int().min(0).max(1_000_000);

export const stringListSchema = z.array(z.string().trim().min(1).max(500)).max(30);

export const valuationPatchSchema = z
  .object({
    currency: z.string().trim().min(1).max(8).optional(),
    confirmedPenaltyMinor: moneyMinorSchema.optional(),
    potentialLossMinor: moneyMinorSchema.optional(),
    lossProbability: probabilitySchema.optional(),
    confirmedBenefitMinor: moneyMinorSchema.optional(),
    potentialBenefitMinor: moneyMinorSchema.optional(),
    successProbability: probabilitySchema.optional(),
    completionCostMoneyMinor: moneyMinorSchema.optional(),
    estimatedMinutes: minutesSchema.nullable().optional(),
    timeOverheadMinutes: minutesSchema.optional(),
    mentalLoad: z.number().int().min(0).max(100).optional(),
    energyRequired: z.enum(ENERGY_LEVELS).nullable().optional(),
    dailyDelayCostMinor: moneyMinorSchema.optional(),
    delayRiskProbabilityPerDay: probabilitySchema.optional(),
    dailyEffortIncreaseMinutes: minutesSchema.optional(),
    delayUpsideDecayPerDay: probabilitySchema.optional(),
    upsideLostAfterDeadline: z.boolean().optional(),
    confidence: probabilitySchema.optional(),
    assumptions: z.array(z.string().trim().min(1).max(500)).max(20).optional(),
    isIllustrative: z.boolean().optional()
  })
  .strict();

const nullableString = (max: number) => z.string().max(max).nullable().optional();

export const taskDraftSchema = z
  .object({
    title: z.string().trim().min(1, "Title is required").max(200),
    description: z.string().max(5000).optional(),
    category: z.enum(CATEGORIES).optional(),
    deadline: nullableString(64),
    estimatedMinutes: z.number().int().min(0).max(100_000).nullable().optional(),
    urgencyOverride: z.number().int().min(1).max(5).nullable().optional(),
    importance: z.number().int().min(1).max(5).nullable().optional(),
    energyRequired: z.enum(ENERGY_LEVELS).nullable().optional(),
    actionable: z.boolean().optional(),
    delayingHasCost: z.boolean().nullable().optional(),
    decision: z.enum(["continue", "reconsider", "abandon"]).nullable().optional(),
    blockers: stringListSchema.optional(),
    missingInfo: stringListSchema.optional(),
    potentialOutcomes: stringListSchema.optional(),
    dependenciesNote: stringListSchema.optional(),
    dependencyIds: z.array(z.string().min(1).max(64)).max(30).optional(),
    valuation: valuationPatchSchema.optional(),
    evidenceId: z.string().min(1).max(64).optional(),
    reminderAt: z.string().max(64).optional(),
    isIllustrative: z.boolean().optional()
  })
  .strict();

export const taskCreateSchema = taskDraftSchema;

export const taskUpdateSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    description: z.string().max(5000).optional(),
    category: z.enum(CATEGORIES).optional(),
    deadline: nullableString(64),
    estimatedMinutes: z.number().int().min(0).max(100_000).nullable().optional(),
    urgencyOverride: z.number().int().min(1).max(5).nullable().optional(),
    importance: z.number().int().min(1).max(5).nullable().optional(),
    energyRequired: z.enum(ENERGY_LEVELS).nullable().optional(),
    actionable: z.boolean().optional(),
    delayingHasCost: z.boolean().nullable().optional(),
    decision: z.enum(["continue", "reconsider", "abandon"]).nullable().optional(),
    blockers: stringListSchema.optional(),
    missingInfo: stringListSchema.optional(),
    potentialOutcomes: stringListSchema.optional(),
    dependenciesNote: stringListSchema.optional(),
    dependencyIds: z.array(z.string().min(1).max(64)).max(30).optional()
  })
  .strict();

export const bulkCreateSchema = z.object({
  tasks: z.array(taskDraftSchema).min(1).max(20),
  source: z.enum(["manual", "text", "voice", "document", "local"]).optional()
});

export const captureTextSchema = z.object({
  text: z.string().trim().min(1, "Text is required").max(8000),
  persist: z.boolean().optional().default(false)
});

export const overrideSchema = z.object({
  score: z.number().min(0).max(100),
  reason: z.string().trim().max(500).optional()
});

export const outcomeSchema = z.object({
  outcome: z.enum(COMPLETION_OUTCOMES),
  actualMinutes: minutesSchema.optional(),
  verifiedValueMinor: moneyMinorSchema.optional(),
  timeSavedMinutes: minutesSchema.optional(),
  opportunitiesUnlocked: z.number().int().min(0).max(10_000).optional(),
  reusableAssets: z.number().int().min(0).max(10_000).optional(),
  mentalLoadReduced: z.number().int().min(0).max(100).optional(),
  verifiedOutcome: z.string().max(2000).optional(),
  notes: z.string().max(5000).optional(),
  reason: z.string().max(2000).optional(),
  newDeadline: nullableString(64),
  postponeDays: z.number().int().min(1).max(3650).optional(),
  waitingFor: z.string().max(500).optional(),
  blocker: z.string().max(500).optional()
});

export const abandonSchema = z.object({
  reason: z.string().max(2000).optional(),
  notes: z.string().max(5000).optional(),
  actualMinutes: minutesSchema.optional()
});

export const delaySimulationSchema = z.object({
  delayDays: z.number().int().min(0).max(3650)
});

export const analysisRequestSchema = z.object({
  applyValuationSuggestions: z.boolean().optional().default(false)
});

export const planRequestSchema = z.object({
  engine: z.enum(["auto", "sarvam", "local"]).optional().default("auto")
});

export const deliverableRequestSchema = z.object({
  type: z.enum(DELIVERABLE_TYPES),
  instructions: z.string().max(2000).optional(),
  engine: z.enum(["auto", "sarvam", "local"]).optional().default("auto")
});

export const deliverableUpdateSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  content: z.string().min(1).max(50_000).optional(),
  status: z.enum(["draft", "accepted", "discarded"]).optional()
});

export const settingsUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    currency: z.string().trim().min(1).max(8).optional(),
    timezone: z.string().trim().min(1).max(64).optional(),
    availableMinutesPerDay: z.number().int().min(5).max(720).optional(),
    energyPreference: z.enum(ENERGY_LEVELS).optional(),
    hourlyValueMinor: moneyMinorSchema.nullable().optional(),
    workStartHour: z.number().int().min(0).max(23).optional(),
    workEndHour: z.number().int().min(1).max(24).optional(),
    ttsLanguageCode: z.string().trim().min(2).max(10).optional(),
    ttsSpeaker: z.string().trim().max(64).nullable().optional(),
    briefIncludeNarration: z.boolean().optional()
  })
  .strict();

export const dailyBriefRequestSchema = z.object({
  availableMinutes: z.number().int().min(5).max(720).optional(),
  energy: z.enum(ENERGY_LEVELS).optional(),
  mode: z.enum(["standard", "ten_minute"]).optional().default("standard"),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  includeNarration: z.boolean().optional().default(true)
});

export const speechRequestSchema = z.object({
  text: z.string().trim().min(1).max(6000),
  languageCode: z.string().trim().min(2).max(10).optional()
});

export const recurrenceCreateSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(5000).optional(),
  category: z.enum(CATEGORIES).optional(),
  frequency: z.enum(RECURRENCE_FREQUENCIES),
  interval: z.number().int().min(1).max(365).optional().default(1),
  dayOfWeek: z.number().int().min(0).max(6).nullable().optional(),
  dayOfMonth: z.number().int().min(1).max(31).nullable().optional(),
  startAt: z.string().max(64).optional(),
  estimatedMinutes: z.number().int().min(0).max(100_000).nullable().optional(),
  deadlineOffsetDays: z.number().int().min(0).max(365).optional().default(0),
  valuationTemplate: valuationPatchSchema.optional(),
  generateNow: z.boolean().optional().default(true)
});

export const recurrenceUpdateSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    description: z.string().max(5000).optional(),
    category: z.enum(CATEGORIES).optional(),
    frequency: z.enum(RECURRENCE_FREQUENCIES).optional(),
    interval: z.number().int().min(1).max(365).optional(),
    dayOfWeek: z.number().int().min(0).max(6).nullable().optional(),
    dayOfMonth: z.number().int().min(1).max(31).nullable().optional(),
    nextRunAt: z.string().max(64).optional(),
    estimatedMinutes: z.number().int().min(0).max(100_000).nullable().optional(),
    deadlineOffsetDays: z.number().int().min(0).max(365).optional(),
    valuationTemplate: valuationPatchSchema.optional(),
    active: z.boolean().optional()
  })
  .strict();

export const manualEvidenceSchema = z.object({
  title: z.string().trim().min(1).max(200),
  kind: z.enum(["text", "bill", "email", "notice", "note", "other"]).optional().default("text"),
  contentText: z.string().min(1).max(20_000)
});

export const reminderCreateSchema = z.object({
  message: z.string().trim().min(1).max(500).optional(),
  remindAt: z.string().min(1).max(64),
  type: z.enum(["deadline", "custom", "recurrence"]).optional().default("custom")
});

export const reminderUpdateSchema = z.object({
  status: z.enum(["scheduled", "sent", "dismissed", "cancelled"])
});
