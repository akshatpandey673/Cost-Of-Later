import { formatMoney } from "@/lib/money";
import { clamp } from "@/lib/money";
import { DAY_MS } from "@/lib/dates";
import {
  normalizeValuation,
  simulateDelay,
  urgencyFromDeadline,
  type EconomicSnapshot,
  type ValuationInput
} from "@/lib/economics/engine";

export const RANK_WEIGHTS = {
  urgency: 0.22,
  netValue: 0.22,
  delayRisk: 0.22,
  effort: 0.1,
  confidence: 0.09,
  leverage: 0.15
} as const;

export const RANK_DELAY_HORIZON_DAYS = 3;

export interface RankableTaskInput {
  id: string;
  title: string;
  category: string;
  status: string;
  deadline: Date | string | null;
  estimatedMinutes: number | null;
  urgencyOverride?: number | null;
  postponeCount?: number;
  overrideScore?: number | null;
  overrideReason?: string | null;
  valuation: ValuationInput | null;
  dependentsCount?: number;
  dependentsUnlockValueMinor?: number;
  unresolvedDependencies?: number;
}

export interface RankingBreakdown {
  urgency: number;
  netValue: number;
  delayRisk: number;
  effort: number;
  confidence: number;
  leverage: number;
  actionabilityMultiplier: number;
}

export interface RankedTask {
  taskId: string;
  title: string;
  category: string;
  status: string;
  deadline: Date | string | null;
  score: number;
  computedScore: number;
  overridden: boolean;
  overrideReason: string | null;
  breakdown: RankingBreakdown;
  expectedBenefitMinor: number;
  expectedNetValueMinor: number;
  expectedRiskMinor: number;
  expectedUpsideMinor: number;
  laterTaxMinor: number;
  delayExposureMinor: number;
  estimatedMinutes: number | null;
  confidence: number;
  dependentsCount: number;
  reason: string;
  delayConsequence: { moneyMinor: number; timeMinutes: number; text: string };
  recommendation: "do_next" | "schedule" | "reconsider" | "unblock";
}

/** Log-scale normalisation so small and large money amounts are comparable without a fixed currency budget. */
export function moneyScore(minor: number): number {
  if (!Number.isFinite(minor) || minor <= 0) return 0;
  // 1 rupee -> ~5, 1,000 rupees -> 50, 1 lakh rupees -> ~83, 10 lakh rupees -> 100
  return clamp((100 * Math.log10(1 + minor / 100)) / 6, 0, 100);
}

export function effortScore(minutes: number | null | undefined): number {
  if (minutes === null || minutes === undefined) return 40;
  return clamp(100 - (Math.max(0, minutes) / 240) * 100, 0, 100);
}

export function leverageScore(dependentsCount: number, dependentsUnlockValueMinor: number): number {
  if (dependentsCount <= 0) return 0;
  const base = dependentsCount * 35;
  const valueBonus = dependentsUnlockValueMinor > 0 ? Math.min(30, moneyScore(dependentsUnlockValueMinor) * 0.3) : 0;
  return clamp(base + valueBonus, 0, 100);
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function evaluateTask(input: RankableTaskInput, now: Date = new Date()): RankedTask | null {
  if (input.status === "completed" || input.status === "abandoned") return null;

  const valuation = normalizeValuation(input.valuation ?? {});
  const deadline = input.deadline ? (input.deadline instanceof Date ? input.deadline : new Date(input.deadline)) : null;
  const sim = simulateDelay(valuation, RANK_DELAY_HORIZON_DAYS, { now, deadline });
  const nowSnap: EconomicSnapshot = sim.now;

  const urgency = urgencyFromDeadline(deadline, now, input.urgencyOverride ?? null);
  const netValue = moneyScore(nowSnap.netExpectedValueMinor);
  const delayRisk = moneyScore(sim.comparison.laterTaxMinor);
  const effort = effortScore(input.estimatedMinutes ?? valuation.estimatedMinutes);
  const confidence = clamp(valuation.confidence, 0, 1) * 100;
  const dependentsCount = input.dependentsCount ?? 0;
  const leverage = leverageScore(dependentsCount, input.dependentsUnlockValueMinor ?? 0);

  const weighted =
    RANK_WEIGHTS.urgency * urgency +
    RANK_WEIGHTS.netValue * netValue +
    RANK_WEIGHTS.delayRisk * delayRisk +
    RANK_WEIGHTS.effort * effort +
    RANK_WEIGHTS.confidence * confidence +
    RANK_WEIGHTS.leverage * leverage;

  let actionabilityMultiplier = 1;
  const unresolved = input.unresolvedDependencies ?? 0;
  if (input.status === "blocked" || input.status === "waiting") actionabilityMultiplier = 0.5;
  else if (unresolved > 0) actionabilityMultiplier = 0.65;

  const computedScore = round2(clamp(weighted * actionabilityMultiplier, 0, 100));
  const overridden = input.overrideScore !== null && input.overrideScore !== undefined;
  const score = overridden ? round2(clamp(input.overrideScore as number, 0, 100)) : computedScore;

  const expectedBenefit = Math.max(0, nowSnap.expectedUpsideMinor - nowSnap.completionCostMoneyMinor);
  const laterTax = sim.comparison.laterTaxMinor;
  const extraTime = Math.max(0, sim.comparison.extraEffortMinutes);

  const parts: { label: string; value: number; weight: number }[] = [
    { label: `urgency (${Math.round(urgency)}/100)`, value: urgency, weight: RANK_WEIGHTS.urgency },
    { label: `expected net value ${formatMoney(nowSnap.netExpectedValueMinor, valuation.currency)}`, value: netValue, weight: RANK_WEIGHTS.netValue },
    { label: `delay risk ${formatMoney(laterTax, valuation.currency)} over ${RANK_DELAY_HORIZON_DAYS} days`, value: delayRisk, weight: RANK_WEIGHTS.delayRisk },
    { label: `${dependentsCount > 0 ? `unlocks ${dependentsCount} dependent task(s)` : "leverage (no dependent tasks)"}`, value: leverage, weight: RANK_WEIGHTS.leverage },
    { label: `effort ${input.estimatedMinutes ?? valuation.estimatedMinutes ?? "unknown"} min`, value: effort, weight: RANK_WEIGHTS.effort },
    { label: `estimate confidence ${Math.round(confidence)}%`, value: confidence, weight: RANK_WEIGHTS.confidence }
  ];
  parts.sort((a, b) => b.weight * b.value - a.weight * a.value);
  const top = parts.slice(0, 3).filter((p) => p.value > 0);
  const reasonBits: string[] = [];
  if (top.length > 0) {
    reasonBits.push(...top.map((p) => p.label));
  } else {
    reasonBits.push("no material urgency, value or delay cost is currently estimated");
  }
  if (overridden) {
    reasonBits.unshift(`manual priority override ${score}`);
    if (input.overrideReason) reasonBits.push(`reason: ${input.overrideReason}`);
  }
  if (actionabilityMultiplier < 1) {
    reasonBits.push(
      input.status === "blocked"
        ? "score reduced because the task is blocked"
        : input.status === "waiting"
          ? "score reduced because it is waiting on someone else"
          : `score reduced because ${unresolved} prerequisite task(s) are unfinished`
    );
  }

  let delayText: string;
  if (laterTax > 0) {
    delayText = `Waiting ${RANK_DELAY_HORIZON_DAYS} days is estimated to add ${formatMoney(laterTax, valuation.currency)} of expected exposure${
      extraTime > 0 ? ` and ${extraTime} minutes of extra effort` : ""
    }.`;
  } else {
    delayText = `No financial delay cost is currently estimated for the next ${RANK_DELAY_HORIZON_DAYS} days.`;
  }

  let recommendation: RankedTask["recommendation"] = "schedule";
  if (input.status === "blocked" || input.status === "waiting" || unresolved > 0) recommendation = "unblock";
  else if (score >= 45 && actionabilityMultiplier === 1) recommendation = "do_next";
  else if (computedScore < 20 && nowSnap.netExpectedValueMinor < 0 && (input.postponeCount ?? 0) >= 2) recommendation = "reconsider";

  return {
    taskId: input.id,
    title: input.title,
    category: input.category,
    status: input.status,
    deadline: input.deadline,
    score,
    computedScore,
    overridden,
    overrideReason: input.overrideReason ?? null,
    breakdown: {
      urgency: round1(urgency),
      netValue: round1(netValue),
      delayRisk: round1(delayRisk),
      effort: round1(effort),
      confidence: round1(confidence),
      leverage: round1(leverage),
      actionabilityMultiplier
    },
    expectedBenefitMinor: expectedBenefit,
    expectedNetValueMinor: nowSnap.netExpectedValueMinor,
    expectedRiskMinor: nowSnap.expectedRiskMinor,
    expectedUpsideMinor: nowSnap.expectedUpsideMinor,
    laterTaxMinor: laterTax,
    delayExposureMinor: sim.comparison.delayExposureMinor,
    estimatedMinutes: input.estimatedMinutes ?? valuation.estimatedMinutes,
    confidence: valuation.confidence,
    dependentsCount,
    reason: reasonBits.join("; "),
    delayConsequence: { moneyMinor: laterTax, timeMinutes: extraTime, text: delayText },
    recommendation
  };
}

export function rankTasks(inputs: RankableTaskInput[], now: Date = new Date()): RankedTaskWithRank[] {
  const evaluated = inputs
    .map((input) => evaluateTask(input, now))
    .filter((item): item is RankedTask => item !== null);

  evaluated.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.breakdown.urgency !== a.breakdown.urgency) return b.breakdown.urgency - a.breakdown.urgency;
    if (b.expectedNetValueMinor !== a.expectedNetValueMinor) return b.expectedNetValueMinor - a.expectedNetValueMinor;
    const ad = a.deadline ? new Date(a.deadline).getTime() : Number.POSITIVE_INFINITY;
    const bd = b.deadline ? new Date(b.deadline).getTime() : Number.POSITIVE_INFINITY;
    if (ad !== bd) return ad - bd;
    return a.taskId.localeCompare(b.taskId);
  });

  return evaluated.map((item, index) => ({ ...item, rank: index + 1 }));
}

export type RankedTaskWithRank = RankedTask & { rank: number };

export function daysToDeadline(deadline: Date | string | null, now: Date = new Date()): number | null {
  if (!deadline) return null;
  const d = deadline instanceof Date ? deadline : new Date(deadline);
  if (Number.isNaN(d.getTime())) return null;
  return Math.ceil((d.getTime() - now.getTime()) / DAY_MS) || 0;
}
