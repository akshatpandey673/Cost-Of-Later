import { createHash } from "node:crypto";
import { prisma } from "@/lib/db";
import { conflict, notFound } from "@/lib/errors";
import { toMajor } from "@/lib/money";
import { safeJsonStringify } from "@/lib/json";
import { llmAnalyzeTask, llmGenerateDeliverable, llmGeneratePlan, currentLlmModel, type LlmTaskContext } from "@/lib/sarvam/llm";
import { prismAssessTask, type PrismTaskAssessment, type PrismTaskState } from "@/lib/sarvam/prism";
import { getServiceAvailability, isServiceAvailable, requireService } from "@/lib/sarvam/config";
import { localActionPlan, localDeliverableTemplate } from "@/lib/execution/localPlan";
import { getTaskDetail, updateValuation, type TaskDetailResult, type PlanStepRecord } from "@/lib/tasks/service";
import type { DeliverableType } from "@/lib/types";
import type { z } from "zod";
import type { analysisRequestSchema, deliverableUpdateSchema } from "@/lib/schemas";

export type AnalysisRequestInput = z.infer<typeof analysisRequestSchema>;
export type DeliverableUpdateInput = z.infer<typeof deliverableUpdateSchema>;
export type EngineChoice = "auto" | "sarvam" | "local";

/* -------------------------------------------------------------------------- */
/* Shared context builders                                                    */
/* -------------------------------------------------------------------------- */

function evidenceExcerpt(detail: TaskDetailResult): string | undefined {
  const parts: string[] = [];
  for (const item of detail.evidence) {
    const text = [item.title, item.contentText, item.extractedJson].filter(Boolean).join(": ");
    if (text.trim()) parts.push(text.trim());
    if (parts.join("\n").length > 1600) break;
  }
  const joined = parts.join("\n").slice(0, 2000);
  return joined || undefined;
}

export function buildLlmTaskContext(detail: TaskDetailResult, now: Date): LlmTaskContext {
  const v = detail.valuationInput;
  return {
    title: detail.title,
    description: detail.description,
    category: detail.category,
    status: detail.status,
    deadline: detail.deadline ? detail.deadline.toISOString() : null,
    estimatedMinutes: detail.estimatedMinutes ?? v.estimatedMinutes,
    blockers: detail.blockersList,
    missingInfo: detail.missingInfoList,
    potentialOutcomes: detail.potentialOutcomesList,
    dependenciesNote: detail.dependenciesNoteList,
    valuation: {
      currency: v.currency,
      confirmedPenaltyMajor: toMajor(v.confirmedPenaltyMinor),
      potentialLossMajor: toMajor(v.potentialLossMinor),
      lossProbability: v.lossProbability,
      confirmedBenefitMajor: toMajor(v.confirmedBenefitMinor),
      potentialBenefitMajor: toMajor(v.potentialBenefitMinor),
      successProbability: v.successProbability,
      completionCostMajor: toMajor(v.completionCostMoneyMinor),
      estimatedMinutes: v.estimatedMinutes,
      timeOverheadMinutes: v.timeOverheadMinutes,
      mentalLoad: v.mentalLoad,
      energyRequired: v.energyRequired,
      dailyDelayCostMajor: toMajor(v.dailyDelayCostMinor),
      delayRiskProbabilityPerDay: v.delayRiskProbabilityPerDay,
      dailyEffortIncreaseMinutes: v.dailyEffortIncreaseMinutes,
      delayUpsideDecayPerDay: v.delayUpsideDecayPerDay,
      upsideLostAfterDeadline: v.upsideLostAfterDeadline,
      confidence: v.confidence
    },
    evidenceExcerpt: evidenceExcerpt(detail),
    dependentTasks: detail.dependents.map((d) => d.task.title),
    now: now.toISOString()
  };
}

export function buildPrismState(detail: TaskDetailResult, now: Date): PrismTaskState {
  const v = detail.valuationInput;
  return {
    title: detail.title,
    description: detail.description,
    category: detail.category,
    deadline: detail.deadline ? detail.deadline.toISOString() : null,
    estimatedMinutes: detail.estimatedMinutes ?? v.estimatedMinutes,
    blockers: detail.blockersList,
    missingInfo: detail.missingInfoList,
    potentialOutcomes: detail.potentialOutcomesList,
    dependencies: detail.dependenciesNoteList,
    financial: {
      confirmedPenaltyMajor: v.confirmedPenaltyMinor > 0 ? toMajor(v.confirmedPenaltyMinor) : null,
      potentialLossMajor: v.potentialLossMinor > 0 ? toMajor(v.potentialLossMinor) : null,
      potentialBenefitMajor: v.potentialBenefitMinor > 0 ? toMajor(v.potentialBenefitMinor) : null
    },
    dependentTasks: detail.dependents.map((d) => d.task.title),
    evidenceExcerpt: evidenceExcerpt(detail),
    now: now.toISOString()
  };
}

function hashInput(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

async function logAi(params: {
  userId: string;
  taskId: string | null;
  kind: string;
  model: string;
  inputHash: string;
  inputExcerpt?: string | null;
  output?: unknown;
  status?: string;
  error?: string | null;
  tokensIn?: number;
  tokensOut?: number;
}): Promise<void> {
  await prisma.aIAnalysis.create({
    data: {
      userId: params.userId,
      taskId: params.taskId,
      kind: params.kind,
      model: params.model,
      inputHash: params.inputHash,
      inputExcerpt: params.inputExcerpt ? params.inputExcerpt.slice(0, 1000) : null,
      outputJson: params.output === undefined ? null : safeJsonStringify(params.output),
      status: params.status ?? "ok",
      error: params.error ?? null,
      tokensIn: params.tokensIn ?? null,
      tokensOut: params.tokensOut ?? null
    }
  });
}

function ensureOpenForAi(detail: TaskDetailResult, action: string): void {
  if (detail.status === "completed" || detail.status === "abandoned") {
    throw conflict(`This task is closed. Reopen it before you ${action}.`);
  }
}

/* -------------------------------------------------------------------------- */
/* Task analysis                                                              */
/* -------------------------------------------------------------------------- */

export interface TaskAnalysisSuggestion {
  category: string;
  urgency: number;
  importance: number;
  timeSensitivity: number;
  actionability: number;
  delayHasCost: boolean;
  unlocksOutcomes: boolean;
  shouldContinue: "continue" | "reconsider" | "abandon";
  summary: string;
  blockers: string[];
  missingInfo: string[];
  dependencies: string[];
  potentialOutcomes: string[];
  suggestedLossProbability: number | null;
  suggestedSuccessProbability: number | null;
  assumptions: string[];
}

export interface TaskAnalysisResult {
  taskId: string;
  source: "sarvam" | "cache";
  model: string;
  inputHash: string;
  generatedAt: string;
  analysis: TaskAnalysisSuggestion;
  prism: PrismTaskAssessment | null;
  prismError: string | null;
  appliedToValuation: string[];
  notes: string[];
}

const PROMPT_VERSION = 1;

export async function analyzeTask(
  userId: string,
  taskId: string,
  input: AnalysisRequestInput = { applyValuationSuggestions: false },
  now: Date = new Date()
): Promise<TaskAnalysisResult> {
  const detail = await getTaskDetail(userId, taskId, now);
  ensureOpenForAi(detail, "analyse it with Sarvam");

  const context = buildLlmTaskContext(detail, now);
  const model = currentLlmModel();
  const prismAvailable = isServiceAvailable("prism");
  const inputForHash = {
    promptVersion: PROMPT_VERSION,
    model,
    prismAvailable,
    task: { ...context, now: undefined }
  };
  const inputHash = hashInput(inputForHash);

  const cached = await prisma.aIAnalysis.findFirst({
    where: { userId, taskId, kind: "analysis", inputHash, status: "ok" },
    orderBy: { createdAt: "desc" }
  });

  let result: TaskAnalysisResult;
  if (cached?.outputJson) {
    try {
      const parsed = JSON.parse(cached.outputJson) as Omit<TaskAnalysisResult, "source">;
      result = { ...parsed, source: "cache" };
    } catch {
      result = await runFreshAnalysis({ userId, taskId, context, detail, model, inputHash, prismAvailable, now });
    }
  } else {
    result = await runFreshAnalysis({ userId, taskId, context, detail, model, inputHash, prismAvailable, now });
  }

  const applied: string[] = [];
  if (input.applyValuationSuggestions) {
    const patch: { lossProbability?: number; successProbability?: number } = {};
    if (result.analysis.suggestedLossProbability !== null) patch.lossProbability = result.analysis.suggestedLossProbability;
    if (result.analysis.suggestedSuccessProbability !== null) patch.successProbability = result.analysis.suggestedSuccessProbability;
    if (Object.keys(patch).length > 0) {
      // Re-check the task is still open before writing; closed tasks are rejected by updateValuation.
      const fresh = await prisma.task.findFirst({ where: { id: taskId, userId }, select: { status: true } });
      if (fresh && fresh.status !== "completed" && fresh.status !== "abandoned") {
        await updateValuation(userId, taskId, patch, now, {
          source: "ai_suggestion",
          note: `Applied AI probability suggestions (${Object.keys(patch).join(", ")}). Amounts were not changed.`
        });
        applied.push(...Object.keys(patch));
      }
    }
  }

  return { ...result, appliedToValuation: applied };
}

async function runFreshAnalysis(params: {
  userId: string;
  taskId: string;
  context: LlmTaskContext;
  detail: TaskDetailResult;
  model: string;
  inputHash: string;
  prismAvailable: boolean;
  now: Date;
}): Promise<TaskAnalysisResult> {
  const { userId, taskId, context, detail, model, inputHash, prismAvailable, now } = params;
  requireService("llm");

  let llmResult;
  try {
    llmResult = await llmAnalyzeTask(context);
  } catch (error) {
    await logAi({
      userId,
      taskId,
      kind: "analysis",
      model,
      inputHash,
      inputExcerpt: context.title,
      status: "error",
      error: error instanceof Error ? error.message : String(error)
    });
    throw error;
  }

  let prism: PrismTaskAssessment | null = null;
  let prismError: string | null = null;
  if (prismAvailable) {
    try {
      prism = await prismAssessTask(buildPrismState(detail, now));
    } catch (error) {
      prismError = error instanceof Error ? error.message : String(error);
      await logAi({
        userId,
        taskId,
        kind: "prism_assessment",
        model: getServiceAvailability("prism").model,
        inputHash,
        inputExcerpt: context.title,
        status: "error",
        error: prismError
      });
    }
  }

  const analysis: TaskAnalysisSuggestion = llmResult.data;
  const notes: string[] = [];
  if (!prismAvailable) notes.push("Sarvam Prism is not configured or disabled; analysis contains the LLM assessment only.");
  if (prismError) notes.push(`Sarvam Prism assessment failed: ${prismError}`);

  const result: TaskAnalysisResult = {
    taskId,
    source: "sarvam",
    model: llmResult.model,
    inputHash,
    generatedAt: now.toISOString(),
    analysis,
    prism,
    prismError,
    appliedToValuation: [],
    notes
  };

  const stored = { ...result, source: "sarvam" as const };

  await prisma.$transaction(async (tx) => {
    await tx.aIAnalysis.create({
      data: {
        userId,
        taskId,
        kind: "analysis",
        model: llmResult.model,
        inputHash,
        inputExcerpt: context.title.slice(0, 500),
        outputJson: safeJsonStringify(stored),
        status: "ok",
        tokensIn: llmResult.tokensIn ?? null,
        tokensOut: llmResult.tokensOut ?? null
      }
    });
    if (prism) {
      await tx.aIAnalysis.create({
        data: {
          userId,
          taskId,
          kind: "prism_assessment",
          model: prism.model,
          inputHash,
          inputExcerpt: context.title.slice(0, 500),
          outputJson: safeJsonStringify(prism),
          status: "ok",
          tokensIn: prism.tokensIn ?? null
        }
      });
    }
    await tx.task.update({
      where: { id: taskId },
      data: {
        aiSummary: analysis.summary,
        aiAnalysisJson: safeJsonStringify(stored),
        aiAnalyzedAt: now,
        aiInputHash: inputHash,
        aiSource: llmResult.model
      }
    });
    await tx.taskEvent.create({
      data: {
        userId,
        taskId,
        type: "ai_analyzed",
        message: "Task analysed with Sarvam",
        data: safeJsonStringify({ model: llmResult.model, prismUsed: Boolean(prism), summary: analysis.summary }),
        actor: "system"
      }
    });
  });

  return result;
}

/* -------------------------------------------------------------------------- */
/* Execution plan                                                             */
/* -------------------------------------------------------------------------- */

export interface GeneratedPlanResult {
  id: string;
  taskId: string;
  version: number;
  isCurrent: boolean;
  summary: string;
  firstAction: string;
  steps: PlanStepRecord[];
  totalMinutes: number;
  source: string;
  model: string | null;
  createdAt: Date;
}

function shouldUseSarvam(service: "llm", engine: EngineChoice): boolean {
  if (engine === "local") return false;
  if (engine === "sarvam") {
    requireService(service);
    return true;
  }
  return isServiceAvailable(service);
}

export async function generatePlan(
  userId: string,
  taskId: string,
  opts: { engine?: EngineChoice } = {},
  now: Date = new Date()
): Promise<GeneratedPlanResult> {
  const engine = opts.engine ?? "auto";
  const detail = await getTaskDetail(userId, taskId, now);
  ensureOpenForAi(detail, "generate a plan");

  let summary: string;
  let firstAction: string;
  let steps: PlanStepRecord[];
  let totalMinutes: number;
  let source: "sarvam" | "local";
  let model: string | null = null;

  if (shouldUseSarvam("llm", engine)) {
    const context = buildLlmTaskContext(detail, now);
    const existing = detail.deliverables.map((d) => `${d.type}: ${d.title}`);
    const inputHash = hashInput({ promptVersion: PROMPT_VERSION, kind: "plan", model: currentLlmModel(), task: { ...context, now: undefined } });
    try {
      const result = await llmGeneratePlan(context, existing);
      const plan = result.data;
      summary = plan.summary;
      firstAction = plan.firstAction;
      steps = plan.steps.map((step) => ({ ...step, done: false }));
      totalMinutes = plan.totalMinutes;
      source = "sarvam";
      model = result.model;
      await logAi({
        userId,
        taskId,
        kind: "plan",
        model: result.model,
        inputHash,
        inputExcerpt: context.title,
        output: plan,
        tokensIn: result.tokensIn,
        tokensOut: result.tokensOut
      });
    } catch (error) {
      await logAi({
        userId,
        taskId,
        kind: "plan",
        model: currentLlmModel(),
        inputHash,
        inputExcerpt: context.title,
        status: "error",
        error: error instanceof Error ? error.message : String(error)
      });
      throw error;
    }
  } else {
    const local = localActionPlan({
      title: detail.title,
      description: detail.description,
      category: detail.category,
      estimatedMinutes: detail.estimatedMinutes
    });
    summary = local.summary;
    firstAction = local.firstAction;
    steps = local.steps.map((step) => ({ ...step, done: false }));
    totalMinutes = local.totalMinutes;
    source = "local";
  }

  const saved = await prisma.$transaction(async (tx) => {
    const latest = await tx.actionPlan.findFirst({ where: { taskId, userId }, orderBy: { version: "desc" }, select: { version: true } });
    const version = (latest?.version ?? 0) + 1;
    await tx.actionPlan.updateMany({ where: { taskId, userId, isCurrent: true }, data: { isCurrent: false } });
    const plan = await tx.actionPlan.create({
      data: {
        userId,
        taskId,
        version,
        isCurrent: true,
        summary,
        firstAction,
        steps: JSON.stringify(steps),
        totalMinutes,
        source,
        model
      }
    });
    await tx.task.update({ where: { id: taskId }, data: { lastActivityAt: now } });
    await tx.taskEvent.create({
      data: {
        userId,
        taskId,
        type: "plan_generated",
        message: source === "sarvam" ? "Action plan generated with Sarvam" : "Action plan generated locally",
        data: safeJsonStringify({ version, source, model, totalMinutes }),
        actor: "system"
      }
    });
    return plan;
  });

  return {
    id: saved.id,
    taskId: saved.taskId,
    version: saved.version,
    isCurrent: saved.isCurrent,
    summary: saved.summary,
    firstAction: saved.firstAction,
    steps,
    totalMinutes: saved.totalMinutes,
    source: saved.source,
    model: saved.model,
    createdAt: saved.createdAt
  };
}

/* -------------------------------------------------------------------------- */
/* First deliverables                                                         */
/* -------------------------------------------------------------------------- */

export interface DeliverableResult {
  id: string;
  taskId: string;
  type: DeliverableType;
  title: string;
  content: string;
  instructions: string | null;
  status: string;
  source: string;
  model: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export async function generateDeliverable(
  userId: string,
  taskId: string,
  input: { type: DeliverableType; instructions?: string; engine?: EngineChoice },
  now: Date = new Date()
): Promise<DeliverableResult> {
  const engine = input.engine ?? "auto";
  const detail = await getTaskDetail(userId, taskId, now);
  ensureOpenForAi(detail, "generate a deliverable");

  let title: string;
  let content: string;
  let source: "sarvam" | "local";
  let model: string | null = null;

  if (shouldUseSarvam("llm", engine)) {
    const context = buildLlmTaskContext(detail, now);
    const inputHash = hashInput({
      promptVersion: PROMPT_VERSION,
      kind: "deliverable",
      type: input.type,
      instructions: input.instructions ?? null,
      model: currentLlmModel(),
      task: { ...context, now: undefined }
    });
    const inputExcerpt = `${input.type}: ${context.title}`;
    try {
      const result = await llmGenerateDeliverable({ type: input.type, instructions: input.instructions, context });
      title = result.data.title;
      content = result.data.content;
      source = "sarvam";
      model = result.model;
      await logAi({
        userId,
        taskId,
        kind: "deliverable",
        model: result.model,
        inputHash,
        inputExcerpt,
        output: result.data,
        tokensIn: result.tokensIn,
        tokensOut: result.tokensOut
      });
    } catch (error) {
      await logAi({
        userId,
        taskId,
        kind: "deliverable",
        model: currentLlmModel(),
        inputHash,
        inputExcerpt,
        status: "error",
        error: error instanceof Error ? error.message : String(error)
      });
      throw error;
    }
  } else {
    const local = localDeliverableTemplate({
      type: input.type,
      taskTitle: detail.title,
      taskDescription: detail.description,
      category: detail.category,
      deadline: detail.deadline,
      instructions: input.instructions
    });
    title = local.title;
    content = local.content;
    source = "local";
  }

  const saved = await prisma.$transaction(async (tx) => {
    const deliverable = await tx.deliverable.create({
      data: {
        userId,
        taskId,
        type: input.type,
        title,
        content,
        instructions: input.instructions ?? null,
        status: "draft",
        source,
        model
      }
    });
    await tx.task.update({ where: { id: taskId }, data: { lastActivityAt: now } });
    await tx.taskEvent.create({
      data: {
        userId,
        taskId,
        type: "deliverable_generated",
        message: source === "sarvam" ? `Draft ${input.type} generated with Sarvam` : `Local ${input.type} template generated`,
        data: safeJsonStringify({ deliverableId: deliverable.id, type: input.type, source, model }),
        actor: "system"
      }
    });
    return deliverable;
  });

  return { ...saved, type: saved.type as DeliverableType };
}

export async function updateDeliverable(
  userId: string,
  deliverableId: string,
  patch: DeliverableUpdateInput,
  now: Date = new Date()
): Promise<DeliverableResult> {
  const existing = await prisma.deliverable.findFirst({ where: { id: deliverableId, userId } });
  if (!existing) throw notFound("Deliverable");
  const data: Record<string, unknown> = {};
  if (patch.title !== undefined) data.title = patch.title;
  if (patch.content !== undefined) data.content = patch.content;
  if (patch.status !== undefined) data.status = patch.status;
  if (Object.keys(data).length === 0) return { ...existing, type: existing.type as DeliverableType };

  const updated = await prisma.$transaction(async (tx) => {
    const result = await tx.deliverable.update({ where: { id: deliverableId }, data });
    if (patch.status && patch.status !== existing.status) {
      await tx.taskEvent.create({
        data: {
          userId,
          taskId: existing.taskId,
          type: `deliverable_${patch.status}`,
          message: patch.status === "accepted" ? `Deliverable accepted: ${result.title}` : patch.status === "discarded" ? `Deliverable discarded: ${result.title}` : `Deliverable reopened as draft: ${result.title}`,
          data: safeJsonStringify({ deliverableId, from: existing.status, to: patch.status }),
          actor: "user"
        }
      });
      await tx.task.update({ where: { id: existing.taskId }, data: { lastActivityAt: now } });
    }
    return result;
  });
  return { ...updated, type: updated.type as DeliverableType };
}

export async function deleteDeliverable(userId: string, deliverableId: string): Promise<void> {
  const existing = await prisma.deliverable.findFirst({ where: { id: deliverableId, userId } });
  if (!existing) throw notFound("Deliverable");
  await prisma.deliverable.delete({ where: { id: deliverableId } });
}
