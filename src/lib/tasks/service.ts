import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { badRequest, conflict, notFound } from "@/lib/errors";
import { DAY_MS, formatDate, parseDeadline } from "@/lib/dates";
import { parseJsonObject, parseJsonValue, parseStringArray, stringifyStringArray } from "@/lib/json";
import {
  computeSnapshot,
  defaultCompletionDividend,
  deriveEconomicState,
  normalizeValuation,
  simulateDelay,
  urgencyFromDeadline,
  type ValuationInput
} from "@/lib/economics/engine";
import { taskRankInclude, valuationToInput, type ValuationRecord } from "@/lib/priority";
import { evaluateTask, type RankedTask } from "@/lib/ranking";
import { OPEN_STATUSES, type EconomicState, type TaskStatus } from "@/lib/types";
import type {
  abandonSchema,
  manualEvidenceSchema,
  outcomeSchema,
  overrideSchema,
  taskCreateSchema,
  taskUpdateSchema,
  valuationPatchSchema
} from "@/lib/schemas";

export type CreateTaskInput = z.infer<typeof taskCreateSchema>;
export type UpdateTaskInput = z.infer<typeof taskUpdateSchema>;
export type ValuationPatchInput = z.infer<typeof valuationPatchSchema>;
export type OutcomeInput = z.infer<typeof outcomeSchema>;

/* -------------------------------------------------------------------------- */
/* Includes & helpers                                                         */
/* -------------------------------------------------------------------------- */

export const taskDetailInclude = {
  valuations: { orderBy: { version: "desc" } },
  events: { orderBy: { createdAt: "desc" }, take: 100 },
  evidence: { orderBy: { createdAt: "desc" } },
  actionPlans: { orderBy: { version: "desc" } },
  deliverables: { orderBy: { createdAt: "desc" } },
  completionRecords: { orderBy: { createdAt: "desc" } },
  reminders: { orderBy: { remindAt: "asc" } },
  dependencies: { include: { dependsOn: { select: { id: true, title: true, status: true, deadline: true } } } },
  dependents: { include: { task: { select: { id: true, title: true, status: true, deadline: true } } } },
  recurrence: { select: { id: true, title: true, frequency: true, interval: true, nextRunAt: true, active: true } }
} satisfies Prisma.TaskInclude;

export type TaskDetailRecord = Prisma.TaskGetPayload<{ include: typeof taskDetailInclude }>;
export type PlanStepRecord = { title: string; detail: string; minutes: number; done?: boolean };

function parseSteps(value: string): PlanStepRecord[] {
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
      .map((item) => ({
        title: String(item.title ?? ""),
        detail: String(item.detail ?? ""),
        minutes: Number.isFinite(Number(item.minutes)) ? Number(item.minutes) : 0,
        done: Boolean(item.done)
      }));
  } catch {
    return [];
  }
}

function deadlineOrThrow(value: string | null | undefined, field = "deadline"): Date | null {
  if (value === null || value === undefined || value.trim() === "") return null;
  const parsed = parseDeadline(value);
  if (!parsed) throw badRequest(`Invalid ${field}: "${value}". Use YYYY-MM-DD or an ISO date-time.`);
  return parsed;
}

function hasAnyValuationInput(v: ValuationPatchInput | undefined): boolean {
  if (!v) return false;
  return Object.keys(v).some((key) => !["currency", "isIllustrative"].includes(key));
}

async function appendEvent(
  tx: Prisma.TransactionClient,
  input: { userId: string; taskId: string; type: string; message?: string | null; data?: unknown; actor?: string }
): Promise<void> {
  await tx.taskEvent.create({
    data: {
      userId: input.userId,
      taskId: input.taskId,
      type: input.type,
      message: input.message ?? null,
      data: input.data === undefined ? null : JSON.stringify(input.data),
      actor: input.actor ?? "user"
    }
  });
}

function valuationNumericDefaults(): Omit<ValuationInput, "estimatedMinutes" | "energyRequired" | "currency"> {
  return {
    confirmedPenaltyMinor: 0,
    potentialLossMinor: 0,
    lossProbability: 0,
    confirmedBenefitMinor: 0,
    potentialBenefitMinor: 0,
    successProbability: 0,
    completionCostMoneyMinor: 0,
    timeOverheadMinutes: 0,
    mentalLoad: 0,
    dailyDelayCostMinor: 0,
    delayRiskProbabilityPerDay: 0,
    dailyEffortIncreaseMinutes: 0,
    delayUpsideDecayPerDay: 0,
    upsideLostAfterDeadline: false,
    confidence: 0.6
  };
}

/* -------------------------------------------------------------------------- */
/* Create / read                                                              */
/* -------------------------------------------------------------------------- */

export async function createTask(
  userId: string,
  input: CreateTaskInput,
  opts?: { now?: Date; source?: string; actor?: string }
): Promise<TaskDetailResult> {
  const now = opts?.now ?? new Date();
  const source = opts?.source ?? "manual";
  const settings = await prisma.userSettings.findUnique({ where: { userId } });
  const currency = input.valuation?.currency ?? settings?.currency ?? "INR";
  const deadline = deadlineOrThrow(input.deadline, "deadline");
  const estimatedMinutes =
    input.estimatedMinutes !== undefined ? input.estimatedMinutes : (input.valuation?.estimatedMinutes ?? null);
  const energyRequired = input.energyRequired ?? input.valuation?.energyRequired ?? null;

  const defaults = valuationNumericDefaults();
  const v = input.valuation;
  const userSupplied = hasAnyValuationInput(v);
  const valuation = normalizeValuation({
    ...defaults,
    currency,
    confirmedPenaltyMinor: v?.confirmedPenaltyMinor ?? 0,
    potentialLossMinor: v?.potentialLossMinor ?? 0,
    lossProbability: v?.lossProbability ?? 0,
    confirmedBenefitMinor: v?.confirmedBenefitMinor ?? 0,
    potentialBenefitMinor: v?.potentialBenefitMinor ?? 0,
    successProbability: v?.successProbability ?? 0,
    completionCostMoneyMinor: v?.completionCostMoneyMinor ?? 0,
    timeOverheadMinutes: v?.timeOverheadMinutes ?? 0,
    mentalLoad: v?.mentalLoad ?? 0,
    dailyDelayCostMinor: v?.dailyDelayCostMinor ?? 0,
    delayRiskProbabilityPerDay: v?.delayRiskProbabilityPerDay ?? 0,
    dailyEffortIncreaseMinutes: v?.dailyEffortIncreaseMinutes ?? 0,
    delayUpsideDecayPerDay: v?.delayUpsideDecayPerDay ?? 0,
    upsideLostAfterDeadline: v?.upsideLostAfterDeadline ?? false,
    confidence: v?.confidence ?? (userSupplied ? 0.8 : 0.6),
    estimatedMinutes,
    energyRequired
  });

  const initialState = deriveEconomicState({
    status: "open",
    deadline,
    postponeCount: 0,
    actualMinutes: 0,
    valuation,
    now
  });

  const dependencyIds = Array.from(new Set(input.dependencyIds ?? [])).filter(Boolean);
  const validDependencies = dependencyIds.length
    ? await prisma.task.findMany({ where: { userId, id: { in: dependencyIds } }, select: { id: true } })
    : [];

  const taskId = await prisma.$transaction(async (tx) => {
    const task = await tx.task.create({
      data: {
        userId,
        title: input.title,
        description: input.description ?? "",
        category: input.category ?? "other",
        status: "open",
        economicState: initialState,
        deadline,
        estimatedMinutes,
        urgencyOverride: input.urgencyOverride ?? null,
        importance: input.importance ?? null,
        energyRequired,
        actionable: input.actionable ?? true,
        delayingHasCost: input.delayingHasCost ?? null,
        decision: input.decision ?? null,
        blockers: stringifyStringArray(input.blockers),
        missingInfo: stringifyStringArray(input.missingInfo),
        potentialOutcomes: stringifyStringArray(input.potentialOutcomes),
        dependenciesNote: stringifyStringArray(input.dependenciesNote),
        source,
        isIllustrative: input.isIllustrative ?? false,
        lastActivityAt: now,
        valuations: {
          create: {
            userId,
            version: 1,
            isCurrent: true,
            currency,
            confirmedPenaltyMinor: valuation.confirmedPenaltyMinor,
            potentialLossMinor: valuation.potentialLossMinor,
            lossProbability: valuation.lossProbability,
            confirmedBenefitMinor: valuation.confirmedBenefitMinor,
            potentialBenefitMinor: valuation.potentialBenefitMinor,
            successProbability: valuation.successProbability,
            completionCostMoneyMinor: valuation.completionCostMoneyMinor,
            estimatedMinutes,
            timeOverheadMinutes: valuation.timeOverheadMinutes,
            mentalLoad: valuation.mentalLoad,
            energyRequired,
            dailyDelayCostMinor: valuation.dailyDelayCostMinor,
            delayRiskProbabilityPerDay: valuation.delayRiskProbabilityPerDay,
            dailyEffortIncreaseMinutes: valuation.dailyEffortIncreaseMinutes,
            delayUpsideDecayPerDay: valuation.delayUpsideDecayPerDay,
            upsideLostAfterDeadline: valuation.upsideLostAfterDeadline,
            confidence: valuation.confidence,
            assumptions: v?.assumptions?.length ? JSON.stringify(v.assumptions) : null,
            source: userSupplied ? "user" : "default",
            isIllustrative: input.isIllustrative ?? false
          }
        }
      },
      select: { id: true }
    });

    if (validDependencies.length) {
      await tx.taskDependency.createMany({
        data: validDependencies.map((dep) => ({ taskId: task.id, dependsOnId: dep.id }))
      });
    }

    if (input.evidenceId) {
      const evidence = await tx.evidence.findFirst({ where: { id: input.evidenceId, userId } });
      if (evidence) await tx.evidence.update({ where: { id: evidence.id }, data: { taskId: task.id } });
    }

    let reminderAt: Date | null = null;
    if (input.reminderAt) reminderAt = deadlineOrThrow(input.reminderAt, "reminderAt");
    if (reminderAt) {
      await tx.reminder.create({
        data: { userId, taskId: task.id, type: "custom", message: `Reminder: ${input.title}`, remindAt: reminderAt }
      });
    } else if (deadline) {
      await tx.reminder.create({
        data: { userId, taskId: task.id, type: "deadline", message: `Deadline: ${input.title}`, remindAt: deadline }
      });
    }

    await appendEvent(tx, {
      userId,
      taskId: task.id,
      type: "created",
      message: `Task created from ${source} capture`,
      data: { source, initialEconomicState: initialState },
      actor: opts?.actor ?? (source === "manual" || source === "local" ? "user" : "system")
    });

    return task.id;
  });

  return getTaskDetail(userId, taskId, now);
}

export function createTasksFromDrafts(
  userId: string,
  drafts: CreateTaskInput[],
  opts?: { now?: Date; source?: string; actor?: string }
): Promise<TaskDetailResult[]> {
  return drafts.reduce<Promise<TaskDetailResult[]>>(async (chain, draft) => {
    const results = await chain;
    results.push(await createTask(userId, draft, opts));
    return results;
  }, Promise.resolve([]));
}

export interface TaskDerived {
  economicState: EconomicState;
  storedEconomicState: EconomicState;
  urgencyScore: number;
  snapshotNow: ReturnType<typeof computeSnapshot>;
  defaultDelaySimulation: ReturnType<typeof simulateDelay>;
  dependentsCount: number;
  unresolvedDependencies: number;
  acceptedDeliverables: number;
}

export interface TaskDetailResult extends Omit<TaskDetailRecord, "actionPlans" | "events" | "blockers" | "missingInfo" | "potentialOutcomes" | "dependenciesNote"> {
  blockersList: string[];
  missingInfoList: string[];
  potentialOutcomesList: string[];
  dependenciesNoteList: string[];
  currentValuation: ValuationRecord | null;
  valuationInput: ValuationInput;
  assumptionsList: string[];
  currentActionPlan: (Omit<TaskDetailRecord["actionPlans"][number], "steps"> & { steps: PlanStepRecord[] }) | null;
  actionPlans: (Omit<TaskDetailRecord["actionPlans"][number], "steps"> & { steps: PlanStepRecord[] })[];
  events: (Omit<TaskDetailRecord["events"][number], "data"> & { data: unknown })[];
  aiAnalysis: unknown;
  derived: TaskDerived;
}

export async function getTaskDetail(userId: string, taskId: string, now: Date = new Date()): Promise<TaskDetailResult> {
  const task = await prisma.task.findFirst({ where: { id: taskId, userId }, include: taskDetailInclude });
  if (!task) throw notFound("Task");

  const currentValuation = task.valuations.find((v) => v.isCurrent) ?? task.valuations[0] ?? null;
  const base = valuationToInput(currentValuation) ?? normalizeValuation({ estimatedMinutes: task.estimatedMinutes, energyRequired: task.energyRequired });
  const valuationInput = normalizeValuation({
    ...valuationToInput(base),
    estimatedMinutes: task.estimatedMinutes ?? base.estimatedMinutes,
    energyRequired: task.energyRequired ?? base.energyRequired
  });

  const snapshotNow = computeSnapshot(valuationInput, 0, { now, deadline: task.deadline });
  const defaultDelaySimulation = simulateDelay(valuationInput, 7, { now, deadline: task.deadline });
  const derivedState = deriveEconomicState({
    status: task.status,
    deadline: task.deadline,
    postponeCount: task.postponeCount,
    actualMinutes: task.actualMinutes,
    valuation: valuationInput,
    now
  });

  const actionPlans = task.actionPlans.map((plan) => ({ ...plan, steps: parseSteps(plan.steps) }));
  const events = task.events.map((event) => ({ ...event, data: parseJsonValue(event.data) }));
  const activeDependents = task.dependents.filter((d) => (OPEN_STATUSES as string[]).includes(d.task.status));
  const unresolvedDependencies = task.dependencies.filter(
    (d) => d.dependsOn.status !== "completed" && d.dependsOn.status !== "abandoned"
  ).length;

  return {
    ...task,
    blockersList: parseStringArray(task.blockers),
    missingInfoList: parseStringArray(task.missingInfo),
    potentialOutcomesList: parseStringArray(task.potentialOutcomes),
    dependenciesNoteList: parseStringArray(task.dependenciesNote),
    currentValuation,
    valuationInput,
    assumptionsList: currentValuation ? parseStringArray(currentValuation.assumptions) : [],
    currentActionPlan: actionPlans.find((p) => p.isCurrent) ?? actionPlans[0] ?? null,
    actionPlans,
    events,
    aiAnalysis: parseJsonObject(task.aiAnalysisJson),
    derived: {
      economicState: derivedState,
      storedEconomicState: task.economicState as EconomicState,
      urgencyScore: urgencyFromDeadline(task.deadline, now, task.urgencyOverride),
      snapshotNow,
      defaultDelaySimulation,
      dependentsCount: activeDependents.length,
      unresolvedDependencies,
      acceptedDeliverables: task.deliverables.filter((d) => d.status === "accepted").length
    }
  };
}

/* -------------------------------------------------------------------------- */
/* List                                                                       */
/* -------------------------------------------------------------------------- */

export interface TaskListItem {
  id: string;
  title: string;
  description: string;
  category: string;
  status: string;
  economicState: EconomicState;
  deadline: Date | null;
  estimatedMinutes: number | null;
  postponeCount: number;
  isIllustrative: boolean;
  source: string;
  createdAt: Date;
  updatedAt: Date;
  overrideScore: number | null;
  aiSummary: string | null;
  metrics: Pick<
    RankedTask,
    | "score"
    | "computedScore"
    | "overridden"
    | "breakdown"
    | "expectedBenefitMinor"
    | "expectedNetValueMinor"
    | "expectedRiskMinor"
    | "expectedUpsideMinor"
    | "laterTaxMinor"
    | "delayExposureMinor"
    | "reason"
    | "delayConsequence"
    | "recommendation"
    | "dependentsCount"
    | "confidence"
  > | null;
  laterTaxMinor: number;
  expectedRiskMinor: number;
}

export interface TaskListFilters {
  status?: "open" | "closed" | "all" | TaskStatus;
  category?: string;
  q?: string;
  sort?: "score" | "deadline" | "created" | "updated";
}

export async function listTasks(userId: string, filters: TaskListFilters = {}, now: Date = new Date()): Promise<{ items: TaskListItem[]; counts: Record<string, number> }> {
  const rows = await prisma.task.findMany({
    where: { userId, ...(filters.category ? { category: filters.category } : {}) },
    include: taskRankInclude,
    orderBy: { createdAt: "desc" }
  });

  const counts: Record<string, number> = { total: rows.length, open: 0, in_progress: 0, blocked: 0, waiting: 0, completed: 0, partially_completed: 0, abandoned: 0 };
  for (const row of rows) counts[row.status] = (counts[row.status] ?? 0) + 1;
  counts.active = counts.open + counts.in_progress + counts.blocked + counts.waiting;

  const query = filters.q?.trim().toLowerCase();
  const items: TaskListItem[] = [];
  for (const row of rows) {
    if (filters.status === "open" && !(OPEN_STATUSES as string[]).includes(row.status)) continue;
    if (filters.status === "closed" && (OPEN_STATUSES as string[]).includes(row.status)) continue;
    if (filters.status && !["open", "closed", "all"].includes(filters.status) && row.status !== filters.status) continue;
    if (query && !`${row.title} ${row.description}`.toLowerCase().includes(query)) continue;

    const input = {
      id: row.id,
      title: row.title,
      category: row.category,
      status: row.status,
      deadline: row.deadline,
      estimatedMinutes: row.estimatedMinutes,
      urgencyOverride: row.urgencyOverride,
      postponeCount: row.postponeCount,
      overrideScore: row.overrideScore,
      overrideReason: row.overrideReason,
      valuation: valuationToInput(row.valuations.find((v) => v.isCurrent) ?? row.valuations[0] ?? null),
      dependentsCount: row.dependents.filter((d) => (OPEN_STATUSES as string[]).includes(d.task.status)).length,
      dependentsUnlockValueMinor: 0,
      unresolvedDependencies: row.dependencies.filter((d) => d.dependsOn.status !== "completed" && d.dependsOn.status !== "abandoned").length
    };
    const evaluation = evaluateTask(input, now);
    const valuation = input.valuation ?? normalizeValuation({});
    const sim = simulateDelay(valuation, 3, { now, deadline: row.deadline });
    const economicState = deriveEconomicState({
      status: row.status,
      deadline: row.deadline,
      postponeCount: row.postponeCount,
      actualMinutes: row.actualMinutes,
      valuation,
      now
    });

    items.push({
      id: row.id,
      title: row.title,
      description: row.description,
      category: row.category,
      status: row.status,
      economicState,
      deadline: row.deadline,
      estimatedMinutes: row.estimatedMinutes,
      postponeCount: row.postponeCount,
      isIllustrative: row.isIllustrative,
      source: row.source,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      overrideScore: row.overrideScore,
      aiSummary: row.aiSummary,
      metrics: evaluation
        ? {
            score: evaluation.score,
            computedScore: evaluation.computedScore,
            overridden: evaluation.overridden,
            breakdown: evaluation.breakdown,
            expectedBenefitMinor: evaluation.expectedBenefitMinor,
            expectedNetValueMinor: evaluation.expectedNetValueMinor,
            expectedRiskMinor: evaluation.expectedRiskMinor,
            expectedUpsideMinor: evaluation.expectedUpsideMinor,
            laterTaxMinor: evaluation.laterTaxMinor,
            delayExposureMinor: evaluation.delayExposureMinor,
            reason: evaluation.reason,
            delayConsequence: evaluation.delayConsequence,
            recommendation: evaluation.recommendation,
            dependentsCount: evaluation.dependentsCount,
            confidence: evaluation.confidence
          }
        : null,
      laterTaxMinor: evaluation ? evaluation.laterTaxMinor : sim.comparison.laterTaxMinor,
      expectedRiskMinor: sim.now.expectedRiskMinor
    });
  }

  const sort = filters.sort ?? "score";
  items.sort((a, b) => {
    if (sort === "score") {
      const as = a.metrics?.score ?? -1;
      const bs = b.metrics?.score ?? -1;
      if (bs !== as) return bs - as;
      return b.updatedAt.getTime() - a.updatedAt.getTime();
    }
    if (sort === "deadline") {
      const ad = a.deadline ? a.deadline.getTime() : Number.POSITIVE_INFINITY;
      const bd = b.deadline ? b.deadline.getTime() : Number.POSITIVE_INFINITY;
      if (ad !== bd) return ad - bd;
      return (b.metrics?.score ?? -1) - (a.metrics?.score ?? -1);
    }
    if (sort === "created") return b.createdAt.getTime() - a.createdAt.getTime();
    return b.updatedAt.getTime() - a.updatedAt.getTime();
  });

  return { items, counts };
}

/* -------------------------------------------------------------------------- */
/* Update                                                                     */
/* -------------------------------------------------------------------------- */

export async function updateTask(userId: string, taskId: string, patch: UpdateTaskInput, now: Date = new Date()): Promise<TaskDetailResult> {
  const existing = await prisma.task.findFirst({
    where: { id: taskId, userId },
    include: { valuations: { where: { isCurrent: true }, orderBy: { version: "desc" }, take: 1 } }
  });
  if (!existing) throw notFound("Task");

  const data: Prisma.TaskUpdateInput = {};
  const changed: string[] = [];

  if (patch.title !== undefined) {
    data.title = patch.title;
    changed.push("title");
  }
  if (patch.description !== undefined) {
    data.description = patch.description;
    changed.push("description");
  }
  if (patch.category !== undefined) {
    data.category = patch.category;
    changed.push("category");
  }
  if (patch.deadline !== undefined) {
    data.deadline = deadlineOrThrow(patch.deadline, "deadline");
    changed.push("deadline");
  }
  if (patch.estimatedMinutes !== undefined) {
    data.estimatedMinutes = patch.estimatedMinutes;
    changed.push("estimatedMinutes");
  }
  if (patch.urgencyOverride !== undefined) {
    data.urgencyOverride = patch.urgencyOverride;
    changed.push("urgencyOverride");
  }
  if (patch.importance !== undefined) {
    data.importance = patch.importance;
    changed.push("importance");
  }
  if (patch.energyRequired !== undefined) {
    data.energyRequired = patch.energyRequired;
    changed.push("energyRequired");
  }
  if (patch.actionable !== undefined) {
    data.actionable = patch.actionable;
    changed.push("actionable");
  }
  if (patch.delayingHasCost !== undefined) {
    data.delayingHasCost = patch.delayingHasCost;
    changed.push("delayingHasCost");
  }
  if (patch.decision !== undefined) {
    data.decision = patch.decision;
    changed.push("decision");
  }
  if (patch.blockers !== undefined) {
    data.blockers = stringifyStringArray(patch.blockers);
    changed.push("blockers");
  }
  if (patch.missingInfo !== undefined) {
    data.missingInfo = stringifyStringArray(patch.missingInfo);
    changed.push("missingInfo");
  }
  if (patch.potentialOutcomes !== undefined) {
    data.potentialOutcomes = stringifyStringArray(patch.potentialOutcomes);
    changed.push("potentialOutcomes");
  }
  if (patch.dependenciesNote !== undefined) {
    data.dependenciesNote = stringifyStringArray(patch.dependenciesNote);
    changed.push("dependenciesNote");
  }
  if (patch.dependencyIds !== undefined) changed.push("dependencyIds");

  if (changed.length === 0) return getTaskDetail(userId, taskId, now);

  const result = await prisma.$transaction(async (tx) => {
    if (patch.dependencyIds !== undefined) {
      const ids = Array.from(new Set(patch.dependencyIds)).filter((id) => id !== taskId);
      const valid = ids.length
        ? await tx.task.findMany({ where: { userId, id: { in: ids } }, select: { id: true } })
        : [];
      await tx.taskDependency.deleteMany({ where: { taskId } });
      if (valid.length) {
        await tx.taskDependency.createMany({ data: valid.map((dep) => ({ taskId, dependsOnId: dep.id })) });
      }
    }

    const updated = await tx.task.update({
      where: { id: taskId },
      data: { ...data, lastActivityAt: now },
      include: { valuations: { where: { isCurrent: true }, orderBy: { version: "desc" }, take: 1 }, dependencies: { include: { dependsOn: { select: { status: true } } } } }
    });

    if (patch.estimatedMinutes !== undefined || patch.energyRequired !== undefined) {
      await tx.valuation.updateMany({
        where: { taskId, isCurrent: true },
        data: {
          ...(patch.estimatedMinutes !== undefined ? { estimatedMinutes: patch.estimatedMinutes } : {}),
          ...(patch.energyRequired !== undefined ? { energyRequired: patch.energyRequired } : {})
        }
      });
    }

    const valuation = normalizeValuation({
      ...valuationToInput(updated.valuations[0] ?? null),
      estimatedMinutes: updated.estimatedMinutes,
      energyRequired: updated.energyRequired
    });
    const state = deriveEconomicState({
      status: updated.status,
      deadline: updated.deadline,
      postponeCount: updated.postponeCount,
      actualMinutes: updated.actualMinutes,
      valuation,
      now
    });
    if (state !== updated.economicState) {
      await tx.task.update({ where: { id: taskId }, data: { economicState: state } });
    }

    await appendEvent(tx, {
      userId,
      taskId,
      type: "updated",
      message: `Updated: ${changed.join(", ")}`,
      data: { changed }
    });
    return taskId;
  });

  return getTaskDetail(userId, result, now);
}

/* -------------------------------------------------------------------------- */
/* Valuation (versioned, history preserved)                                   */
/* -------------------------------------------------------------------------- */

export async function updateValuation(
  userId: string,
  taskId: string,
  patch: ValuationPatchInput,
  now: Date = new Date(),
  opts: { source?: string; note?: string } = {}
): Promise<TaskDetailResult> {
  const task = await prisma.task.findFirst({
    where: { id: taskId, userId },
    include: { valuations: { orderBy: { version: "desc" } } }
  });
  if (!task) throw notFound("Task");
  if (task.status === "completed" || task.status === "abandoned") {
    throw conflict("This task is closed. Reopen it before editing its valuation.");
  }

  const current = task.valuations.find((v) => v.isCurrent) ?? task.valuations[0] ?? null;
  const base = valuationToInput(current) ?? normalizeValuation({ estimatedMinutes: task.estimatedMinutes, energyRequired: task.energyRequired });
  const mergedSource = { ...base, ...patch };
  const merged = normalizeValuation({
    ...mergedSource,
    currency: patch.currency ?? base.currency,
    estimatedMinutes: patch.estimatedMinutes !== undefined ? patch.estimatedMinutes : (task.estimatedMinutes ?? base.estimatedMinutes),
    energyRequired: patch.energyRequired !== undefined ? patch.energyRequired : (task.energyRequired ?? base.energyRequired),
    confidence: patch.confidence ?? base.confidence
  });
  const assumptions =
    patch.assumptions !== undefined
      ? stringifyStringArray(patch.assumptions)
      : current?.assumptions ?? null;
  const version = (task.valuations[0]?.version ?? 0) + 1;
  const isIllustrative = patch.isIllustrative ?? current?.isIllustrative ?? task.isIllustrative;

  const newState = deriveEconomicState({
    status: task.status,
    deadline: task.deadline,
    postponeCount: task.postponeCount,
    actualMinutes: task.actualMinutes,
    valuation: merged,
    now
  });

  await prisma.$transaction(async (tx) => {
    await tx.valuation.updateMany({ where: { taskId, isCurrent: true }, data: { isCurrent: false } });
    await tx.valuation.create({
      data: {
        userId,
        taskId,
        version,
        isCurrent: true,
        currency: merged.currency,
        confirmedPenaltyMinor: merged.confirmedPenaltyMinor,
        potentialLossMinor: merged.potentialLossMinor,
        lossProbability: merged.lossProbability,
        confirmedBenefitMinor: merged.confirmedBenefitMinor,
        potentialBenefitMinor: merged.potentialBenefitMinor,
        successProbability: merged.successProbability,
        completionCostMoneyMinor: merged.completionCostMoneyMinor,
        estimatedMinutes: merged.estimatedMinutes,
        timeOverheadMinutes: merged.timeOverheadMinutes,
        mentalLoad: merged.mentalLoad,
        energyRequired: merged.energyRequired,
        dailyDelayCostMinor: merged.dailyDelayCostMinor,
        delayRiskProbabilityPerDay: merged.delayRiskProbabilityPerDay,
        dailyEffortIncreaseMinutes: merged.dailyEffortIncreaseMinutes,
        delayUpsideDecayPerDay: merged.delayUpsideDecayPerDay,
        upsideLostAfterDeadline: merged.upsideLostAfterDeadline,
        confidence: merged.confidence,
        assumptions,
        source: opts.source ?? "user",
        isIllustrative
      }
    });
    await tx.task.update({
      where: { id: taskId },
      data: {
        estimatedMinutes: merged.estimatedMinutes,
        energyRequired: merged.energyRequired,
        economicState: newState,
        lastActivityAt: now
      }
    });
    await appendEvent(tx, {
      userId,
      taskId,
      type: "valuation_updated",
      message: opts.note ?? `Estimates updated (version ${version})`,
      data: { version, assumptions: assumptions ? parseStringArray(assumptions) : [] }
    });
  });

  return getTaskDetail(userId, taskId, now);
}

/* -------------------------------------------------------------------------- */
/* Overrides                                                                  */
/* -------------------------------------------------------------------------- */

export async function setPriorityOverride(
  userId: string,
  taskId: string,
  input: z.infer<typeof overrideSchema>,
  now: Date = new Date()
): Promise<TaskDetailResult> {
  const task = await prisma.task.findFirst({ where: { id: taskId, userId }, select: { id: true } });
  if (!task) throw notFound("Task");
  await prisma.$transaction(async (tx) => {
    await tx.task.update({
      where: { id: taskId },
      data: { overrideScore: input.score, overrideReason: input.reason ?? null, lastActivityAt: now }
    });
    await appendEvent(tx, {
      userId,
      taskId,
      type: "override_set",
      message: `Priority overridden to ${input.score}${input.reason ? `: ${input.reason}` : ""}`,
      data: { score: input.score, reason: input.reason ?? null }
    });
  });
  return getTaskDetail(userId, taskId, now);
}

export async function clearPriorityOverride(userId: string, taskId: string, now: Date = new Date()): Promise<TaskDetailResult> {
  const task = await prisma.task.findFirst({ where: { id: taskId, userId }, select: { id: true } });
  if (!task) throw notFound("Task");
  await prisma.$transaction(async (tx) => {
    await tx.task.update({ where: { id: taskId }, data: { overrideScore: null, overrideReason: null, lastActivityAt: now } });
    await appendEvent(tx, { userId, taskId, type: "override_cleared", message: "Priority override cleared" });
  });
  return getTaskDetail(userId, taskId, now);
}

/* -------------------------------------------------------------------------- */
/* Lifecycle                                                                  */
/* -------------------------------------------------------------------------- */

async function computeNewlyUnlocked(
  tx: Prisma.TransactionClient,
  taskId: string
): Promise<number> {
  const links = await tx.taskDependency.findMany({
    where: { dependsOnId: taskId },
    include: {
      task: {
        select: {
          id: true,
          status: true,
          dependencies: { include: { dependsOn: { select: { id: true, status: true } } } }
        }
      }
    }
  });
  let count = 0;
  for (const link of links) {
    const dependent = link.task;
    if (!(OPEN_STATUSES as string[]).includes(dependent.status)) continue;
    const allOthersDone = dependent.dependencies.every(
      (dep) => dep.dependsOnId === taskId || dep.dependsOn.status === "completed"
    );
    if (allOthersDone) count += 1;
  }
  return count;
}

export async function recordOutcome(
  userId: string,
  taskId: string,
  input: OutcomeInput,
  now: Date = new Date()
): Promise<TaskDetailResult> {
  const task = await prisma.task.findFirst({
    where: { id: taskId, userId },
    include: { valuations: { where: { isCurrent: true }, orderBy: { version: "desc" }, take: 1 } }
  });
  if (!task) throw notFound("Task");
  if (task.status === "completed" || task.status === "abandoned") {
    throw conflict("This task is already closed. Reopen it before recording another outcome.");
  }

  const valuation = normalizeValuation({
    ...valuationToInput(task.valuations[0] ?? null),
    estimatedMinutes: task.estimatedMinutes,
    energyRequired: task.energyRequired
  });
  const snapshot = computeSnapshot(valuation, 0, { now, deadline: task.deadline });
  const outcome = input.outcome;

  await prisma.$transaction(async (tx) => {
    const actualIncrement = input.actualMinutes ?? 0;

    if (outcome === "completed") {
      const newlyUnlocked = await computeNewlyUnlocked(tx, taskId);
      const acceptedDeliverables = await tx.deliverable.count({ where: { taskId, userId, status: "accepted" } });
      const defaults = defaultCompletionDividend(valuation, {
        newlyUnlockedDependents: newlyUnlocked,
        acceptedDeliverables
      });
      const verifiedValueMinor = input.verifiedValueMinor ?? defaults.verifiedValueMinor;
      await tx.completionRecord.create({
        data: {
          userId,
          taskId,
          outcome: "completed",
          occurredAt: now,
          actualMinutes: input.actualMinutes ?? null,
          verifiedValueMinor,
          timeSavedMinutes: input.timeSavedMinutes ?? defaults.timeSavedMinutes,
          opportunitiesUnlocked: input.opportunitiesUnlocked ?? defaults.opportunitiesUnlocked,
          reusableAssets: input.reusableAssets ?? defaults.reusableAssets,
          mentalLoadReduced: input.mentalLoadReduced ?? defaults.mentalLoadReduced,
          verifiedOutcome: input.verifiedOutcome ?? null,
          notes: input.notes ?? null,
          estimatedMinutesSnapshot: task.estimatedMinutes ?? valuation.estimatedMinutes,
          expectedUpsideSnapshotMinor: snapshot.expectedUpsideMinor,
          expectedRiskSnapshotMinor: snapshot.expectedRiskMinor,
          confirmedPenaltySnapshotMinor: valuation.confirmedPenaltyMinor,
          isIllustrative: task.isIllustrative
        }
      });
      await tx.task.update({
        where: { id: taskId },
        data: {
          status: "completed",
          economicState: "asset",
          completedAt: now,
          actualMinutes: task.actualMinutes + actualIncrement,
          lastActivityAt: now
        }
      });
      await tx.reminder.updateMany({ where: { taskId, status: "scheduled" }, data: { status: "cancelled" } });
      await appendEvent(tx, {
        userId,
        taskId,
        type: "completed",
        message: `Completed. Verified value created: ${verifiedValueMinor} minor units.`,
        data: {
          verifiedValueMinor,
          timeSavedMinutes: input.timeSavedMinutes ?? defaults.timeSavedMinutes,
          opportunitiesUnlocked: input.opportunitiesUnlocked ?? defaults.opportunitiesUnlocked,
          reusableAssets: input.reusableAssets ?? defaults.reusableAssets,
          mentalLoadReduced: input.mentalLoadReduced ?? defaults.mentalLoadReduced,
          verifiedOutcome: input.verifiedOutcome ?? null
        }
      });
      return;
    }

    if (outcome === "partially_completed") {
      await tx.completionRecord.create({
        data: {
          userId,
          taskId,
          outcome: "partially_completed",
          occurredAt: now,
          actualMinutes: input.actualMinutes ?? null,
          verifiedValueMinor: input.verifiedValueMinor ?? 0,
          timeSavedMinutes: input.timeSavedMinutes ?? 0,
          opportunitiesUnlocked: input.opportunitiesUnlocked ?? 0,
          reusableAssets: input.reusableAssets ?? 0,
          mentalLoadReduced: input.mentalLoadReduced ?? 0,
          verifiedOutcome: input.verifiedOutcome ?? null,
          notes: input.notes ?? null,
          estimatedMinutesSnapshot: task.estimatedMinutes ?? valuation.estimatedMinutes,
          expectedUpsideSnapshotMinor: snapshot.expectedUpsideMinor,
          expectedRiskSnapshotMinor: snapshot.expectedRiskMinor,
          confirmedPenaltySnapshotMinor: valuation.confirmedPenaltyMinor,
          isIllustrative: task.isIllustrative
        }
      });
      await tx.task.update({
        where: { id: taskId },
        data: {
          status: "in_progress",
          economicState: "in_progress",
          actualMinutes: task.actualMinutes + actualIncrement,
          lastActivityAt: now
        }
      });
      await appendEvent(tx, {
        userId,
        taskId,
        type: "partially_completed",
        message: input.notes?.trim() ? `Partial progress recorded: ${input.notes.trim()}` : "Partial progress recorded",
        data: { actualMinutes: input.actualMinutes ?? null, verifiedValueMinor: input.verifiedValueMinor ?? 0 }
      });
      return;
    }

    if (outcome === "blocked") {
      const blocker = (input.blocker ?? input.reason ?? "").trim();
      const blockers = parseStringArray(task.blockers);
      if (blocker && !blockers.includes(blocker)) blockers.push(blocker);
      await tx.task.update({
        where: { id: taskId },
        data: {
          status: "blocked",
          economicState: deriveEconomicState({ status: "blocked", deadline: task.deadline, postponeCount: task.postponeCount, actualMinutes: task.actualMinutes + actualIncrement, valuation, now }),
          blockers: blockers.length ? JSON.stringify(blockers) : task.blockers,
          actualMinutes: task.actualMinutes + actualIncrement,
          lastActivityAt: now
        }
      });
      await appendEvent(tx, {
        userId,
        taskId,
        type: "blocked",
        message: blocker ? `Marked blocked: ${blocker}` : "Marked blocked",
        data: { blocker: blocker || null }
      });
      return;
    }

    if (outcome === "waiting") {
      const waitingFor = (input.waitingFor ?? input.reason ?? "").trim();
      await tx.task.update({
        where: { id: taskId },
        data: {
          status: "waiting",
          economicState: deriveEconomicState({ status: "waiting", deadline: task.deadline, postponeCount: task.postponeCount, actualMinutes: task.actualMinutes + actualIncrement, valuation, now }),
          actualMinutes: task.actualMinutes + actualIncrement,
          lastActivityAt: now
        }
      });
      await appendEvent(tx, {
        userId,
        taskId,
        type: "waiting",
        message: waitingFor ? `Waiting for: ${waitingFor}` : "Marked waiting for someone else",
        data: { waitingFor: waitingFor || null }
      });
      return;
    }

    if (outcome === "rescheduled") {
      let newDeadline: Date | null = null;
      if (input.newDeadline !== undefined && input.newDeadline !== null && input.newDeadline.trim() !== "") {
        newDeadline = deadlineOrThrow(input.newDeadline, "newDeadline");
      } else if (input.postponeDays) {
        const base = task.deadline && task.deadline.getTime() > now.getTime() ? task.deadline : now;
        newDeadline = new Date(base.getTime() + input.postponeDays * DAY_MS);
      }
      if (!newDeadline) {
        throw badRequest("Rescheduling requires newDeadline (YYYY-MM-DD) or postponeDays.");
      }
      await tx.task.update({
        where: { id: taskId },
        data: {
          status: "open",
          deadline: newDeadline,
          postponeCount: task.postponeCount + 1,
          lastPostponedAt: now,
          actualMinutes: task.actualMinutes + actualIncrement,
          lastActivityAt: now,
          economicState: deriveEconomicState({ status: "open", deadline: newDeadline, postponeCount: task.postponeCount + 1, actualMinutes: task.actualMinutes + actualIncrement, valuation, now })
        }
      });
      await appendEvent(tx, {
        userId,
        taskId,
        type: "rescheduled",
        message: `Rescheduled from ${task.deadline ? formatDate(task.deadline) : "no deadline"} to ${formatDate(newDeadline)}`,
        data: {
          oldDeadline: task.deadline ? task.deadline.toISOString() : null,
          newDeadline: newDeadline.toISOString(),
          reason: input.reason ?? null
        }
      });
      return;
    }

    // outcome === "abandoned" is handled by abandonTask, but accept it here too.
    await abandonInsideTransaction(tx, {
      task,
      userId,
      now,
      valuation,
      snapshot,
      reason: input.reason,
      notes: input.notes,
      actualMinutes: input.actualMinutes
    });
  });

  return getTaskDetail(userId, taskId, now);
}

async function abandonInsideTransaction(
  tx: Prisma.TransactionClient,
  args: {
    task: { id: string; userId: string; title: string; actualMinutes: number; estimatedMinutes: number | null; isIllustrative: boolean };
    userId: string;
    now: Date;
    valuation: ValuationInput;
    snapshot: ReturnType<typeof computeSnapshot>;
    reason?: string;
    notes?: string;
    actualMinutes?: number;
  }
): Promise<void> {
  const { task, userId, now, valuation, snapshot } = args;
  await tx.completionRecord.create({
    data: {
      userId,
      taskId: task.id,
      outcome: "abandoned",
      occurredAt: now,
      actualMinutes: args.actualMinutes ?? null,
      verifiedValueMinor: 0,
      timeSavedMinutes: 0,
      opportunitiesUnlocked: 0,
      reusableAssets: 0,
      mentalLoadReduced: 0,
      notes: args.notes ?? null,
      reason: args.reason ?? null,
      estimatedMinutesSnapshot: task.estimatedMinutes ?? valuation.estimatedMinutes,
      expectedUpsideSnapshotMinor: snapshot.expectedUpsideMinor,
      expectedRiskSnapshotMinor: snapshot.expectedRiskMinor,
      confirmedPenaltySnapshotMinor: valuation.confirmedPenaltyMinor,
      isIllustrative: task.isIllustrative
    }
  });
  await tx.task.update({
    where: { id: task.id },
    data: {
      status: "abandoned",
      economicState: "written_off",
      abandonedAt: now,
      actualMinutes: task.actualMinutes + (args.actualMinutes ?? 0),
      lastActivityAt: now
    }
  });
  await tx.reminder.updateMany({ where: { taskId: task.id, status: "scheduled" }, data: { status: "cancelled" } });
  await appendEvent(tx, {
    userId,
    taskId: task.id,
    type: "abandoned",
    message: args.reason?.trim() ? `Written off: ${args.reason.trim()}` : "Written off / abandoned",
    data: { reason: args.reason ?? null, notes: args.notes ?? null }
  });
}

export async function abandonTask(
  userId: string,
  taskId: string,
  input: z.infer<typeof abandonSchema> = {},
  now: Date = new Date()
): Promise<TaskDetailResult> {
  const task = await prisma.task.findFirst({
    where: { id: taskId, userId },
    include: { valuations: { where: { isCurrent: true }, orderBy: { version: "desc" }, take: 1 } }
  });
  if (!task) throw notFound("Task");
  if (task.status === "abandoned") throw conflict("This task is already written off.");
  if (task.status === "completed") throw conflict("This task is completed. Reopen it before abandoning it.");

  const valuation = normalizeValuation({
    ...valuationToInput(task.valuations[0] ?? null),
    estimatedMinutes: task.estimatedMinutes,
    energyRequired: task.energyRequired
  });
  const snapshot = computeSnapshot(valuation, 0, { now, deadline: task.deadline });

  await prisma.$transaction(async (tx) => {
    await abandonInsideTransaction(tx, {
      task,
      userId,
      now,
      valuation,
      snapshot,
      reason: input.reason,
      notes: input.notes,
      actualMinutes: input.actualMinutes
    });
  });

  return getTaskDetail(userId, taskId, now);
}

export async function reopenTask(userId: string, taskId: string, now: Date = new Date()): Promise<TaskDetailResult> {
  const task = await prisma.task.findFirst({
    where: { id: taskId, userId },
    include: { valuations: { where: { isCurrent: true }, orderBy: { version: "desc" }, take: 1 } }
  });
  if (!task) throw notFound("Task");
  if (task.status !== "completed" && task.status !== "abandoned") {
    throw conflict("Only completed or abandoned tasks can be reopened.");
  }
  const valuation = normalizeValuation({
    ...valuationToInput(task.valuations[0] ?? null),
    estimatedMinutes: task.estimatedMinutes,
    energyRequired: task.energyRequired
  });
  const state = deriveEconomicState({
    status: "open",
    deadline: task.deadline,
    postponeCount: task.postponeCount,
    actualMinutes: 0,
    valuation,
    now
  });

  await prisma.$transaction(async (tx) => {
    // Prior completion records stay in history but are voided so ledgers do not double count.
    await tx.completionRecord.updateMany({ where: { taskId, isVoided: false }, data: { isVoided: true } });
    await tx.task.update({
      where: { id: taskId },
      data: { status: "open", economicState: state, completedAt: null, abandonedAt: null, lastActivityAt: now }
    });
    await appendEvent(tx, {
      userId,
      taskId,
      type: "reopened",
      message: "Task reopened. Previous completion records were voided but kept in history."
    });
  });

  return getTaskDetail(userId, taskId, now);
}

export async function deleteTask(userId: string, taskId: string): Promise<void> {
  const task = await prisma.task.findFirst({
    where: { id: taskId, userId },
    include: { completionRecords: { select: { id: true } } }
  });
  if (!task) throw notFound("Task");
  if (task.completionRecords.length > 0 || task.status === "completed" || task.status === "partially_completed") {
    throw conflict("Tasks with completion history cannot be deleted. Abandon them instead so the ledger stays accurate.");
  }
  await prisma.task.delete({ where: { id: taskId } });
}

/* -------------------------------------------------------------------------- */
/* Evidence                                                                   */
/* -------------------------------------------------------------------------- */

export async function addManualEvidence(
  userId: string,
  taskId: string,
  input: z.infer<typeof manualEvidenceSchema>,
  now: Date = new Date()
): Promise<TaskDetailResult> {
  const task = await prisma.task.findFirst({ where: { id: taskId, userId }, select: { id: true } });
  if (!task) throw notFound("Task");
  await prisma.$transaction(async (tx) => {
    const evidence = await tx.evidence.create({
      data: {
        userId,
        taskId,
        kind: input.kind,
        title: input.title,
        contentText: input.contentText,
        source: "manual",
        status: "stored"
      }
    });
    await appendEvent(tx, { userId, taskId, type: "evidence_added", message: `Evidence added: ${evidence.title}`, data: { evidenceId: evidence.id, source: "manual" } });
    await tx.task.update({ where: { id: taskId }, data: { lastActivityAt: now } });
  });
  return getTaskDetail(userId, taskId, now);
}

export async function linkEvidence(userId: string, taskId: string, evidenceId: string, now: Date = new Date()): Promise<TaskDetailResult> {
  const [task, evidence] = await Promise.all([
    prisma.task.findFirst({ where: { id: taskId, userId }, select: { id: true } }),
    prisma.evidence.findFirst({ where: { id: evidenceId, userId } })
  ]);
  if (!task) throw notFound("Task");
  if (!evidence) throw notFound("Evidence");
  await prisma.$transaction(async (tx) => {
    await tx.evidence.update({ where: { id: evidenceId }, data: { taskId } });
    await appendEvent(tx, { userId, taskId, type: "evidence_added", message: `Evidence linked: ${evidence.title}`, data: { evidenceId } });
    await tx.task.update({ where: { id: taskId }, data: { lastActivityAt: now } });
  });
  return getTaskDetail(userId, taskId, now);
}
