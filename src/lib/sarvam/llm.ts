import { z } from "zod";
import { AppError } from "@/lib/errors";
import { sarvamRequest, parseJsonLoose } from "@/lib/sarvam/client";
import { requireService, getSarvamConfig } from "@/lib/sarvam/config";
import {
  analysisJsonSchema,
  analysisResponseSchema,
  CATEGORY_DESCRIPTIONS,
  deliverableJsonSchema,
  deliverableResponseSchema,
  extractionJsonSchema,
  extractionResponseSchema,
  narrationJsonSchema,
  narrationResponseSchema,
  planJsonSchema,
  planResponseSchema,
  type ExtractedTask,
  type LlmPlan,
  type LlmTaskAnalysis
} from "@/lib/sarvam/schemas";
import { DELIVERABLE_TYPE_LABELS, type DeliverableType } from "@/lib/types";

const chatResponseSchema = z.object({
  model: z.string().optional(),
  choices: z
    .array(
      z.object({
        message: z.object({
          content: z.string().nullable().optional(),
          reasoning_content: z.string().nullable().optional()
        }),
        finish_reason: z.string().nullable().optional()
      })
    )
    .min(1),
  usage: z
    .object({
      prompt_tokens: z.number().optional(),
      completion_tokens: z.number().optional()
    })
    .optional()
});

export interface LlmJsonOptions<T> {
  system: string;
  user: string;
  schemaName: string;
  jsonSchema: unknown;
  zodSchema: z.ZodType<T>;
  maxTokens?: number;
  temperature?: number;
}

export interface LlmResult<T> {
  data: T;
  model: string;
  tokensIn?: number;
  tokensOut?: number;
}

/**
 * Calls Sarvam 105B with OpenAI-compatible structured outputs on /v2/chat/completions.
 * The returned JSON is always validated with Zod. Invalid or empty responses raise
 * SARVAM_INVALID_RESPONSE; nothing is fabricated or silently repaired with fake data.
 */
export async function llmJson<T>(options: LlmJsonOptions<T>): Promise<LlmResult<T>> {
  const config = requireService("llm");
  const model = config.llmModel;
  const body = {
    model,
    messages: [
      { role: "system", content: options.system },
      { role: "user", content: options.user }
    ],
    temperature: options.temperature ?? 0.2,
    max_tokens: options.maxTokens ?? 2048,
    reasoning_effort: null,
    response_format: {
      type: "json_schema",
      json_schema: {
        name: options.schemaName,
        strict: true,
        schema: options.jsonSchema
      }
    }
  };

  const raw = await sarvamRequest({ service: "llm", path: "/v2/chat/completions", method: "POST", body });
  const parsedChat = chatResponseSchema.safeParse(raw);
  if (!parsedChat.success) {
    throw new AppError(502, "SARVAM_INVALID_RESPONSE", "Sarvam chat response did not have the expected chat.completion shape.", {
      details: parsedChat.error.issues.slice(0, 5)
    });
  }
  const choice = parsedChat.data.choices[0];
  const content = choice.message.content;
  if (!content || !content.trim()) {
    const usedReasoning = Boolean(choice.message.reasoning_content && choice.message.reasoning_content.trim());
    throw new AppError(
      502,
      "SARVAM_INVALID_RESPONSE",
      usedReasoning
        ? "Sarvam returned only reasoning content and no final answer. Increase max_tokens or retry."
        : "Sarvam returned an empty response.",
      { details: { finishReason: choice.finish_reason ?? null } }
    );
  }

  let json: unknown;
  try {
    json = parseJsonLoose(content);
  } catch {
    throw new AppError(502, "SARVAM_INVALID_RESPONSE", "Sarvam returned content that was not valid JSON.", {
      details: { preview: content.slice(0, 300) }
    });
  }

  const validated = options.zodSchema.safeParse(json);
  if (!validated.success) {
    throw new AppError(502, "SARVAM_INVALID_RESPONSE", "Sarvam returned JSON that did not match the required structure.", {
      details: validated.error.issues.slice(0, 8).map((issue) => ({ path: issue.path.join("."), message: issue.message }))
    });
  }

  return {
    data: validated.data,
    model: parsedChat.data.model ?? model,
    tokensIn: parsedChat.data.usage?.prompt_tokens,
    tokensOut: parsedChat.data.usage?.completion_tokens
  };
}

/* -------------------------------------------------------------------------- */
/* Prompting                                                                   */
/* -------------------------------------------------------------------------- */

const EXTRACTION_SYSTEM = `You extract responsibilities from a user's own message for LATER, an economic action app.
Rules:
- Extract every distinct actionable responsibility mentioned. One message can contain several tasks.
- Never invent financial penalties, amounts, deadlines, durations, dependencies or outcomes the user did not state or clearly imply. If unknown, use null (or an empty array).
- Resolve relative deadlines ("Friday", "tomorrow", "next week") using the supplied current date/time. If no deadline is stated or clearly implied, return null.
- estimatedMinutes only when the user stated or clearly implied a duration or the task has an obvious short duration; otherwise null.
- Financial fields are in major currency units (rupees). Use them ONLY when the user stated an amount, fee, bill, price, revenue or cost. confirmedPenaltyMajor = an explicitly stated penalty/late fee. potentialLossMajor = an explicit amount at risk that is not certain. potentialBenefitMajor = a stated reward, revenue or saving that is uncertain. confirmedBenefitMajor = a stated certain amount earned or saved by completing. completionCostMajor = a stated direct cost to complete.
- category must be one of the allowed values. Use the descriptions.
- delayHasRealCost: "yes" only if waiting has a real, identifiable cost (penalty, lost opportunity, deadline, deterioration); "no" if waiting has no material cost; "unknown" if unclear.
- shouldContinue: "continue" normally; "reconsider" or "abandon" only if the user's own words suggest doubt or ending it.
- confidence reflects how well the message supports the extraction (0 to 1).
- extractedFromText must be a short quote from the message that this task came from.
- assumptions: short notes about anything you inferred; empty array if none.
- The user may write or speak in English, Hindi (Devanagari or Romanized/Hinglish), or a mix. Understand all of them, and write every text output (title, description, assumptions, blockers, missingInfo, potentialOutcomes, dependencies, extractedFromText) in clear, concise English.
- Return only the JSON object required by the schema.`;

export function describeCategories(): string {
  return Object.entries(CATEGORY_DESCRIPTIONS)
    .map(([key, description]) => `${key}: ${description}`)
    .join("\n");
}

export async function llmExtractTasks(text: string, now: Date): Promise<LlmResult<{ tasks: ExtractedTask[] }>> {
  const user = `Current date and time (UTC): ${now.toISOString()}
Currency assumed unless stated: INR

Categories:
${describeCategories()}

User message:
"""
${text}
"""

Extract all tasks as {"tasks": [...]} matching the schema.`;

  return llmJson({
    system: EXTRACTION_SYSTEM,
    user,
    schemaName: "later_task_extraction",
    jsonSchema: extractionJsonSchema,
    zodSchema: extractionResponseSchema,
    maxTokens: 4096,
    temperature: 0.1
  });
}

export interface LlmTaskContext {
  title: string;
  description: string;
  category: string;
  status: string;
  deadline: string | null;
  estimatedMinutes: number | null;
  blockers: string[];
  missingInfo: string[];
  potentialOutcomes: string[];
  dependenciesNote: string[];
  valuation: Record<string, unknown>;
  evidenceExcerpt?: string;
  dependentTasks?: string[];
  now: string;
}

const ANALYSIS_SYSTEM = `You assist LATER, an economic action app, by classifying an existing task and surfacing blockers, dependencies and missing information.
Rules:
- Do not invent financial amounts or deadlines. Amounts already in the valuation are the user's estimates; do not change them.
- suggestedLossProbability (0..1) estimates how likely a loss/penalty is if the task is not completed soon; use null when there is no financial dimension. suggestedSuccessProbability (0..1) estimates how likely the positive outcome is if completed; use null when there is no positive outcome.
- category must be one of the allowed values.
- urgency, importance, timeSensitivity, actionability are integers 1 (low) to 5 (high).
- Be concise, practical and non-judgmental.
- Return only the JSON object required by the schema.`;

export async function llmAnalyzeTask(context: LlmTaskContext): Promise<LlmResult<LlmTaskAnalysis>> {
  const user = `Task context (JSON):
${JSON.stringify(context, null, 2)}

Categories:
${describeCategories()}

Return the structured assessment.`;
  return llmJson({
    system: ANALYSIS_SYSTEM,
    user,
    schemaName: "later_task_analysis",
    jsonSchema: analysisJsonSchema,
    zodSchema: analysisResponseSchema,
    maxTokens: 2048,
    temperature: 0.1
  });
}

const PLAN_SYSTEM = `You are the execution planner for LATER. Create a concrete, realistic action plan for one task.
Rules:
- Steps must be specific, immediately doable actions, not vague advice.
- firstAction must be the single smallest action the user can start in the next 5 minutes.
- totalMinutes must equal the sum of step minutes.
- Prefer 3 to 8 steps. Respect the user's estimated effort where given (do not plan for far more time than available unless the task clearly requires it; note any mismatch in the summary).
- Include a ready-to-use artifact when the task naturally needs one (e.g. a short email draft in a step detail for a follow-up, an opener for a call, a checklist for an application).
- Never invent account numbers, email addresses, prices or deadlines.
- Return only the JSON object required by the schema.`;

export async function llmGeneratePlan(context: LlmTaskContext, existingDeliverables: string[] = []): Promise<LlmResult<LlmPlan>> {
  const user = `Task context (JSON):
${JSON.stringify(context, null, 2)}
${existingDeliverables.length ? `\nExisting deliverables already generated for this task:\n- ${existingDeliverables.join("\n- ")}` : ""}

Return the action plan.`;
  return llmJson({
    system: PLAN_SYSTEM,
    user,
    schemaName: "later_action_plan",
    jsonSchema: planJsonSchema,
    zodSchema: planResponseSchema,
    maxTokens: 3000,
    temperature: 0.2
  });
}

const DELIVERABLE_SYSTEM = `You write practical first deliverables for LATER. Produce something the user can edit and send or use immediately.
Rules:
- Match the requested deliverable type and use the task facts supplied.
- Plain text or simple markdown. No preamble like "Here is your email".
- Leave clearly marked placeholders such as [your name], [date], [amount] for facts you do not know. Never invent names, amounts, dates, account numbers or commitments.
- Keep it concise and ready to edit.
- Return only the JSON object required by the schema: {"title": "...", "content": "..."}.`;

export async function llmGenerateDeliverable(input: {
  type: DeliverableType;
  instructions?: string;
  context: LlmTaskContext;
}): Promise<LlmResult<{ title: string; content: string }>> {
  const user = `Deliverable type: ${input.type} (${DELIVERABLE_TYPE_LABELS[input.type]})
${input.instructions ? `Additional instructions from the user: ${input.instructions}\n` : ""}
Task context (JSON):
${JSON.stringify(input.context, null, 2)}

Write the deliverable.`;
  return llmJson({
    system: DELIVERABLE_SYSTEM,
    user,
    schemaName: "later_deliverable",
    jsonSchema: deliverableJsonSchema,
    zodSchema: deliverableResponseSchema,
    maxTokens: 3000,
    temperature: 0.3
  });
}

const NARRATION_SYSTEM = `You narrate LATER's daily action brief. All selection and numbers were computed deterministically by the app.
Rules:
- Use ONLY the facts in the supplied brief JSON. Do not add tasks, values, deadlines or costs that are not present, and do not recalculate numbers.
- Mention the single highest-value next task first and its first action.
- Mention the quick task, the time-sensitive task, anything to reconsider, and one 10-minute rescue if present.
- Calm, direct, non-judgmental tone. 4 to 8 short sentences. No markdown headings or bullet symbols. Suitable to be read aloud.
- Return only the JSON object required by the schema.`;

export async function llmNarrateBrief(briefFacts: unknown): Promise<LlmResult<{ narration: string }>> {
  const user = `Daily brief facts (JSON):
${JSON.stringify(briefFacts, null, 2)}

Write the short spoken narration.`;
  return llmJson({
    system: NARRATION_SYSTEM,
    user,
    schemaName: "later_brief_narration",
    jsonSchema: narrationJsonSchema,
    zodSchema: narrationResponseSchema,
    maxTokens: 1200,
    temperature: 0.2
  });
}

export function currentLlmModel(): string {
  return getSarvamConfig().llmModel;
}
