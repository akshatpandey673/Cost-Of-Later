import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { normalizeValuation, expectedUpsideAt, type ValuationInput } from "@/lib/economics/engine";
import { rankTasks, evaluateTask, type RankableTaskInput, type RankedTask, type RankedTaskWithRank } from "@/lib/ranking";
import { OPEN_STATUSES } from "@/lib/types";

export const taskRankInclude = {
  valuations: { where: { isCurrent: true }, orderBy: { version: "desc" }, take: 1 },
  dependents: {
    include: {
      task: {
        select: {
          id: true,
          status: true,
          estimatedMinutes: true,
          valuations: {
            where: { isCurrent: true },
            select: {
              confirmedBenefitMinor: true,
              potentialBenefitMinor: true,
              successProbability: true
            }
          }
        }
      }
    }
  },
  dependencies: {
    include: { dependsOn: { select: { id: true, status: true } } }
  }
} satisfies Prisma.TaskInclude;

export type TaskWithRankData = Prisma.TaskGetPayload<{ include: typeof taskRankInclude }>;

export type ValuationRecord = Prisma.ValuationGetPayload<object>;

export function valuationToInput(v: Partial<ValuationRecord> | null | undefined): ValuationInput | null {
  if (!v) return null;
  return normalizeValuation({
    currency: v.currency ?? "INR",
    confirmedPenaltyMinor: v.confirmedPenaltyMinor ?? 0,
    potentialLossMinor: v.potentialLossMinor ?? 0,
    lossProbability: v.lossProbability ?? 0,
    confirmedBenefitMinor: v.confirmedBenefitMinor ?? 0,
    potentialBenefitMinor: v.potentialBenefitMinor ?? 0,
    successProbability: v.successProbability ?? 0,
    completionCostMoneyMinor: v.completionCostMoneyMinor ?? 0,
    estimatedMinutes: v.estimatedMinutes ?? null,
    timeOverheadMinutes: v.timeOverheadMinutes ?? 0,
    mentalLoad: v.mentalLoad ?? 0,
    energyRequired: v.energyRequired ?? null,
    dailyDelayCostMinor: v.dailyDelayCostMinor ?? 0,
    delayRiskProbabilityPerDay: v.delayRiskProbabilityPerDay ?? 0,
    dailyEffortIncreaseMinutes: v.dailyEffortIncreaseMinutes ?? 0,
    delayUpsideDecayPerDay: v.delayUpsideDecayPerDay ?? 0,
    upsideLostAfterDeadline: v.upsideLostAfterDeadline ?? false,
    confidence: v.confidence ?? 0.6
  });
}

export function currentValuationOf(task: { valuations?: { isCurrent?: boolean }[] }): ValuationRecord | null {
  const list = task.valuations ?? [];
  return (list.find((v) => v.isCurrent) as ValuationRecord | undefined) ?? (list[0] as ValuationRecord | undefined) ?? null;
}

export function buildRankableInput(task: TaskWithRankData): RankableTaskInput {
  const valuation = valuationToInput(currentValuationOf(task));
  const activeDependents = task.dependents.filter((d) => (OPEN_STATUSES as string[]).includes(d.task.status));
  let dependentsUnlockValueMinor = 0;
  for (const dep of activeDependents) {
    const depValuation = dep.task.valuations[0];
    if (depValuation) {
      dependentsUnlockValueMinor += expectedUpsideAt(
        normalizeValuation({
          confirmedBenefitMinor: depValuation.confirmedBenefitMinor,
          potentialBenefitMinor: depValuation.potentialBenefitMinor,
          successProbability: depValuation.successProbability
        })
      );
    }
  }
  const unresolvedDependencies = task.dependencies.filter(
    (d) => d.dependsOn.status !== "completed" && d.dependsOn.status !== "abandoned"
  ).length;

  return {
    id: task.id,
    title: task.title,
    category: task.category,
    status: task.status,
    deadline: task.deadline,
    estimatedMinutes: task.estimatedMinutes ?? valuation?.estimatedMinutes ?? null,
    urgencyOverride: task.urgencyOverride,
    postponeCount: task.postponeCount,
    overrideScore: task.overrideScore,
    overrideReason: task.overrideReason,
    valuation,
    dependentsCount: activeDependents.length,
    dependentsUnlockValueMinor,
    unresolvedDependencies
  };
}

export interface RankableRows {
  rows: TaskWithRankData[];
  inputs: RankableTaskInput[];
}

export async function loadRankableRows(userId: string): Promise<RankableRows> {
  const rows = await prisma.task.findMany({
    where: { userId },
    include: taskRankInclude,
    orderBy: [{ createdAt: "desc" }]
  });
  return { rows, inputs: rows.map(buildRankableInput) };
}

export async function getRankedTasks(userId: string, now: Date = new Date()): Promise<RankedTaskWithRank[]> {
  const { inputs } = await loadRankableRows(userId);
  return rankTasks(inputs, now) as RankedTaskWithRank[];
}

export async function getRankedTasksWithRecords(
  userId: string,
  now: Date = new Date()
): Promise<{ ranked: RankedTaskWithRank[]; rowsById: Map<string, TaskWithRankData> }> {
  const { rows, inputs } = await loadRankableRows(userId);
  const ranked = rankTasks(inputs, now) as RankedTaskWithRank[];
  return { ranked, rowsById: new Map(rows.map((row) => [row.id, row])) };
}

export function getBestNextTask(userId: string, now: Date = new Date()): Promise<RankedTaskWithRank | null> {
  return getRankedTasks(userId, now).then((ranked) => ranked[0] ?? null);
}

export function evaluateTaskRow(row: TaskWithRankData, now: Date = new Date()): RankedTask | null {
  return evaluateTask(buildRankableInput(row), now);
}
