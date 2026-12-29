import { DAY_MS } from "@/lib/dates";
import { clamp } from "@/lib/money";
import type { EconomicState, EnergyLevel, TaskStatus } from "@/lib/types";

/**
 * LATER deterministic economic engine.
 *
 * Units:
 *   - money: integer minor units (paise for INR)
 *   - time: minutes
 *   - energy: mental load points (0-100)
 *
 * Core formulas (see README for the full model):
 *   expected risk      = confirmed penalty + accrued delay cost + potential loss * probability of loss
 *   expected upside    = confirmed benefit + potential benefit * probability of success
 *   net expected value = expected upside - completion cost
 *   total expected value = expected upside - expected risk - completion cost
 *   delay exposure     = total expected value now - total expected value after delay
 *   Later Tax          = max(0, delay exposure)
 *
 * The engine never invents penalties: every increase after delay comes from an
 * explicit, user-editable assumption (dailyDelayCostMinor, delayRiskProbabilityPerDay,
 * delayUpsideDecayPerDay, dailyEffortIncreaseMinutes, upsideLostAfterDeadline).
 * Relationship and emotional value are never converted to money.
 */

export interface ValuationInput {
  currency: string;
  confirmedPenaltyMinor: number;
  potentialLossMinor: number;
  lossProbability: number;
  confirmedBenefitMinor: number;
  potentialBenefitMinor: number;
  successProbability: number;
  completionCostMoneyMinor: number;
  estimatedMinutes: number | null;
  timeOverheadMinutes: number;
  mentalLoad: number;
  energyRequired: EnergyLevel | string | null;
  dailyDelayCostMinor: number;
  delayRiskProbabilityPerDay: number;
  dailyEffortIncreaseMinutes: number;
  delayUpsideDecayPerDay: number;
  upsideLostAfterDeadline: boolean;
  confidence: number;
}

export interface EconomicSnapshot {
  delayDays: number;
  confirmedPenaltyComponentMinor: number;
  /** Confirmed penalty that is still avoidable at this scenario because the deadline has not passed. */
  deferredConfirmedPenaltyMinor: number;
  probabilityWeightedRiskMinor: number;
  accruedDelayCostMinor: number;
  expectedRiskMinor: number;
  confirmedBenefitComponentMinor: number;
  probabilityWeightedUpsideMinor: number;
  expectedUpsideMinor: number;
  completionCostMoneyMinor: number;
  /** Base estimated effort, excluding extra effort caused by delay. */
  estimatedMinutes: number;
  /** Base effort + delay-induced extra effort + overhead accrued over the delay window. */
  totalEffortMinutes: number;
  delayEffortIncreaseMinutes: number;
  overheadMinutes: number;
  /** expected upside - completion cost (the prompt's Net expected value). */
  netExpectedValueMinor: number;
  /** expected upside - expected risk - completion cost. */
  totalExpectedValueMinor: number;
  effectiveLossProbability: number;
  effectiveSuccessProbability: number;
  upsideExpired: boolean;
}

export interface DelaySimulationOptions {
  now?: Date;
  deadline?: Date | string | null;
}

export interface DelaySimulation {
  currency: string;
  delayDays: number;
  now: EconomicSnapshot;
  afterDelay: EconomicSnapshot;
  abandon: {
    expectedUpsideMinor: number;
    expectedRiskMinor: number;
    completionCostMoneyMinor: number;
    totalExpectedValueMinor: number;
    netExpectedValueMinor: number;
    effortMinutesSaved: number;
    note: string;
  };
  comparison: {
    /** Expected value now minus expected value after the delay. Positive means delay destroys value. */
    delayExposureMinor: number;
    /** Additional expected exposure caused by delaying. Never negative; zero when delay is costless. */
    laterTaxMinor: number;
    extraRiskMinor: number;
    upsideLostMinor: number;
    extraCostMoneyMinor: number;
    extraEffortMinutes: number;
    extraOverheadMinutes: number;
    /** Value of abandoning relative to completing now (positive means abandoning is better financially). */
    abandonVsNowMinor: number;
    delayingHelpsFinancially: boolean;
  };
  explanation: string[];
}

export interface TaskStateInput {
  status: TaskStatus | string;
  deadline?: Date | string | null;
  postponeCount?: number;
  actualMinutes?: number;
  completedAt?: Date | string | null;
  valuation?: ValuationInput | null;
  now?: Date;
}

export function normalizeValuation(input: Partial<ValuationInput>): ValuationInput {
  return {
    currency: input.currency ?? "INR",
    confirmedPenaltyMinor: Math.max(0, Math.round(input.confirmedPenaltyMinor ?? 0)),
    potentialLossMinor: Math.max(0, Math.round(input.potentialLossMinor ?? 0)),
    lossProbability: clamp(input.lossProbability ?? 0, 0, 1),
    confirmedBenefitMinor: Math.max(0, Math.round(input.confirmedBenefitMinor ?? 0)),
    potentialBenefitMinor: Math.max(0, Math.round(input.potentialBenefitMinor ?? 0)),
    successProbability: clamp(input.successProbability ?? 0, 0, 1),
    completionCostMoneyMinor: Math.max(0, Math.round(input.completionCostMoneyMinor ?? 0)),
    estimatedMinutes: input.estimatedMinutes === null || input.estimatedMinutes === undefined ? null : Math.max(0, Math.round(input.estimatedMinutes)),
    timeOverheadMinutes: Math.max(0, Math.round(input.timeOverheadMinutes ?? 0)),
    mentalLoad: Math.max(0, Math.round(input.mentalLoad ?? 0)),
    energyRequired: input.energyRequired ?? null,
    dailyDelayCostMinor: Math.max(0, Math.round(input.dailyDelayCostMinor ?? 0)),
    delayRiskProbabilityPerDay: clamp(input.delayRiskProbabilityPerDay ?? 0, 0, 1),
    dailyEffortIncreaseMinutes: Math.max(0, Math.round(input.dailyEffortIncreaseMinutes ?? 0)),
    delayUpsideDecayPerDay: clamp(input.delayUpsideDecayPerDay ?? 0, 0, 1),
    upsideLostAfterDeadline: Boolean(input.upsideLostAfterDeadline ?? false),
    confidence: clamp(input.confidence ?? 0.6, 0, 1)
  };
}

export function expectedRiskAt(v: ValuationInput): number {
  return (
    Math.max(0, Math.round(v.confirmedPenaltyMinor)) +
    Math.round(Math.max(0, v.potentialLossMinor) * clamp(v.lossProbability, 0, 1))
  );
}

export function expectedUpsideAt(v: ValuationInput): number {
  return (
    Math.max(0, Math.round(v.confirmedBenefitMinor)) +
    Math.round(Math.max(0, v.potentialBenefitMinor) * clamp(v.successProbability, 0, 1))
  );
}

export function computeSnapshot(v: ValuationInput, delayDays: number, opts: DelaySimulationOptions = {}): EconomicSnapshot {
  const d = Math.max(0, delayDays);
  const baseMinutes = Math.max(0, Math.round(v.estimatedMinutes ?? 0));

  const effectiveLossProbability = clamp(v.lossProbability + v.delayRiskProbabilityPerDay * d, 0, 1);
  const rawPenalty = Math.max(0, Math.round(v.confirmedPenaltyMinor));

  // A confirmed penalty is avoidable while the deadline has not passed. If the
  // evaluated action time (now + delay) is after the deadline, or if no deadline
  // is known, the penalty applies. This is the only deadline-crossing effect in
  // the engine; nothing else escalates unless the user supplied an assumption.
  let penaltyApplies = true;
  let deadlineDate: Date | null = null;
  if (opts.deadline) {
    const dl = opts.deadline instanceof Date ? opts.deadline : new Date(opts.deadline);
    if (!Number.isNaN(dl.getTime())) deadlineDate = dl;
  }
  if (deadlineDate && opts.now) {
    penaltyApplies = opts.now.getTime() + d * DAY_MS > deadlineDate.getTime();
  }
  const confirmedPenaltyComponentMinor = penaltyApplies ? rawPenalty : 0;
  const deferredConfirmedPenaltyMinor = penaltyApplies ? 0 : rawPenalty;

  const probabilityWeightedRiskMinor = Math.round(Math.max(0, v.potentialLossMinor) * effectiveLossProbability);
  const accruedDelayCostMinor = Math.max(0, Math.round(v.dailyDelayCostMinor)) * d;
  const expectedRiskMinor = confirmedPenaltyComponentMinor + probabilityWeightedRiskMinor + accruedDelayCostMinor;

  let upsideExpired = false;
  if (v.upsideLostAfterDeadline && deadlineDate && opts.now) {
    upsideExpired = opts.now.getTime() + d * DAY_MS > deadlineDate.getTime();
  }
  const effectivePotentialBenefit = upsideExpired ? 0 : Math.max(0, v.potentialBenefitMinor);
  const effectiveSuccessProbability = clamp(v.successProbability * Math.pow(1 - clamp(v.delayUpsideDecayPerDay, 0, 1), d), 0, 1);
  const confirmedBenefitComponentMinor = Math.max(0, Math.round(v.confirmedBenefitMinor));
  const probabilityWeightedUpsideMinor = Math.round(effectivePotentialBenefit * effectiveSuccessProbability);
  const expectedUpsideMinor = confirmedBenefitComponentMinor + probabilityWeightedUpsideMinor;

  const completionCostMoneyMinor = Math.max(0, Math.round(v.completionCostMoneyMinor));
  const delayEffortIncreaseMinutes = Math.max(0, Math.round(v.dailyEffortIncreaseMinutes)) * d;
  const overheadMinutes = Math.max(0, Math.round(v.timeOverheadMinutes)) * d;
  const totalEffortMinutes = baseMinutes + delayEffortIncreaseMinutes + overheadMinutes;

  const netExpectedValueMinor = expectedUpsideMinor - completionCostMoneyMinor;
  const totalExpectedValueMinor = expectedUpsideMinor - expectedRiskMinor - completionCostMoneyMinor;

  return {
    delayDays: d,
    confirmedPenaltyComponentMinor,
    deferredConfirmedPenaltyMinor,
    probabilityWeightedRiskMinor,
    accruedDelayCostMinor,
    expectedRiskMinor,
    confirmedBenefitComponentMinor,
    probabilityWeightedUpsideMinor,
    expectedUpsideMinor,
    completionCostMoneyMinor,
    estimatedMinutes: baseMinutes,
    totalEffortMinutes,
    delayEffortIncreaseMinutes,
    overheadMinutes,
    netExpectedValueMinor,
    totalExpectedValueMinor,
    effectiveLossProbability,
    effectiveSuccessProbability,
    upsideExpired
  };
}

export function simulateDelay(v: ValuationInput, delayDays: number, opts: DelaySimulationOptions = {}): DelaySimulation {
  const days = Math.max(0, Math.round(delayDays));
  const now = computeSnapshot(v, 0, opts);
  const afterDelay = computeSnapshot(v, days, opts);

  const delayExposureMinor = now.totalExpectedValueMinor - afterDelay.totalExpectedValueMinor;
  const laterTaxMinor = Math.max(0, delayExposureMinor);
  const extraRiskMinor = afterDelay.expectedRiskMinor - now.expectedRiskMinor;
  const upsideLostMinor = now.expectedUpsideMinor - afterDelay.expectedUpsideMinor;
  const extraCostMoneyMinor = afterDelay.completionCostMoneyMinor - now.completionCostMoneyMinor;
  const extraOverheadMinutes = afterDelay.overheadMinutes - now.overheadMinutes;
  const extraEffortMinutes = afterDelay.totalEffortMinutes - now.totalEffortMinutes;

  // Abandoning means the task will not be completed: the confirmed penalty
  // applies even if the deadline is still in the future.
  const abandonRiskMinor =
    Math.max(0, Math.round(v.confirmedPenaltyMinor)) + Math.round(Math.max(0, v.potentialLossMinor) * clamp(v.lossProbability, 0, 1));
  const abandon = {
    expectedUpsideMinor: 0,
    expectedRiskMinor: abandonRiskMinor,
    completionCostMoneyMinor: 0,
    totalExpectedValueMinor: -abandonRiskMinor,
    netExpectedValueMinor: 0,
    effortMinutesSaved: now.totalEffortMinutes,
    note: "Abandoning forfeits the upside and avoids the effort and completion cost, but any confirmed or probable exposure remains."
  };

  const abandonVsNowMinor = abandon.totalExpectedValueMinor - now.totalExpectedValueMinor;

  const explanation: string[] = [];
  if (laterTaxMinor === 0) {
    explanation.push("No additional financial exposure is assumed for this delay; you have not entered any delay-driven cost, decay or risk increase.");
  } else {
    if (extraRiskMinor > 0) explanation.push(`Expected risk rises by ${extraRiskMinor} minor units over ${days} day(s).`);
    if (upsideLostMinor > 0) explanation.push(`Expected upside falls by ${upsideLostMinor} minor units over ${days} day(s).`);
    if (extraCostMoneyMinor > 0) explanation.push(`Completion cost rises by ${extraCostMoneyMinor} minor units.`);
  }
  if (extraEffortMinutes > 0) explanation.push(`Estimated effort increases by ${extraEffortMinutes} minute(s), including overhead.`);
  if (days === 0) explanation.push("A zero-day delay is the baseline scenario.");
  if (delayExposureMinor < 0) explanation.push("With the current assumptions, delaying slightly improves expected financial value, for example by letting an expiring cost pass.");

  return {
    currency: v.currency,
    delayDays: days,
    now,
    afterDelay,
    abandon,
    comparison: {
      delayExposureMinor,
      laterTaxMinor,
      extraRiskMinor,
      upsideLostMinor,
      extraCostMoneyMinor,
      extraEffortMinutes,
      extraOverheadMinutes,
      abandonVsNowMinor,
      delayingHelpsFinancially: delayExposureMinor < 0
    },
    explanation
  };
}

/** Later Tax over a horizon: additional expected exposure caused by waiting `horizonDays`. */
export function laterTax(v: ValuationInput, horizonDays: number, opts: DelaySimulationOptions = {}): number {
  return simulateDelay(v, horizonDays, opts).comparison.laterTaxMinor;
}

export function urgencyFromDeadline(deadline: Date | string | null | undefined, now: Date = new Date(), override?: number | null): number {
  if (override !== null && override !== undefined) {
    const map: Record<number, number> = { 1: 10, 2: 30, 3: 50, 4: 75, 5: 95 };
    const key = clamp(Math.round(override), 1, 5);
    return map[key];
  }
  if (!deadline) return 15;
  const target = deadline instanceof Date ? deadline : new Date(deadline);
  if (Number.isNaN(target.getTime())) return 15;
  const ms = target.getTime() - now.getTime();
  if (ms < 0) return 100;
  const hours = ms / (60 * 60 * 1000);
  const days = ms / DAY_MS;
  if (hours <= 24) return 90;
  if (days <= 3) return 75;
  if (days <= 7) return 55;
  if (days <= 14) return 35;
  if (days <= 30) return 20;
  return 10;
}

export function energyRequiredFromMinutes(minutes: number | null | undefined): EnergyLevel {
  if (minutes === null || minutes === undefined) return "medium";
  if (minutes <= 20) return "low";
  if (minutes <= 60) return "medium";
  return "high";
}

export function deriveEconomicState(input: TaskStateInput): EconomicState {
  const now = input.now ?? new Date();
  const status = input.status;
  if (status === "abandoned") return "written_off";
  if (status === "completed") return "asset";
  if (status === "in_progress" || status === "partially_completed" || (input.actualMinutes ?? 0) > 0) return "in_progress";

  const v = input.valuation ? normalizeValuation(input.valuation) : null;
  if (!v) return "liability";

  const deadline = input.deadline ? (input.deadline instanceof Date ? input.deadline : new Date(input.deadline)) : null;
  const deadlineMs = deadline && !Number.isNaN(deadline.getTime()) ? deadline.getTime() : null;
  const overdue = deadlineMs !== null && deadlineMs < now.getTime();
  const dueSoon = deadlineMs !== null && deadlineMs >= now.getTime() && deadlineMs - now.getTime() <= 2 * DAY_MS;
  const simulation = simulateDelay(v, 3, { now, deadline });
  const hasNearTermDelayRisk = simulation.comparison.laterTaxMinor > 0;
  const certainRiskSoon =
    deadlineMs !== null && v.confirmedPenaltyMinor > 0 && deadlineMs - now.getTime() <= 7 * DAY_MS;
  const likelyLoss = v.lossProbability >= 0.5 && (v.potentialLossMinor > 0 || v.confirmedPenaltyMinor > 0);
  const repeatedlyPostponed = (input.postponeCount ?? 0) >= 3;

  if (overdue || dueSoon || hasNearTermDelayRisk || certainRiskSoon || likelyLoss || repeatedlyPostponed) return "at_risk";
  return "liability";
}

/** Asset-side defaults when a task is completed. Values can be overridden by the user. */
export interface CompletionDividendDefaults {
  verifiedValueMinor: number;
  timeSavedMinutes: number;
  opportunitiesUnlocked: number;
  reusableAssets: number;
  mentalLoadReduced: number;
}

export function defaultCompletionDividend(
  v: ValuationInput | null,
  extras: { newlyUnlockedDependents?: number; acceptedDeliverables?: number } = {}
): CompletionDividendDefaults {
  if (!v) {
    return {
      verifiedValueMinor: 0,
      timeSavedMinutes: 0,
      opportunitiesUnlocked: extras.newlyUnlockedDependents ?? 0,
      reusableAssets: extras.acceptedDeliverables ?? 0,
      mentalLoadReduced: 0
    };
  }
  const normalized = normalizeValuation(v);
  // Avoiding a confirmed penalty is verified money saved once the task is completed.
  const verifiedValueMinor = normalized.confirmedBenefitMinor + normalized.confirmedPenaltyMinor;
  return {
    verifiedValueMinor,
    timeSavedMinutes: normalized.timeOverheadMinutes,
    opportunitiesUnlocked: extras.newlyUnlockedDependents ?? 0,
    reusableAssets: extras.acceptedDeliverables ?? 0,
    mentalLoadReduced: normalized.mentalLoad
  };
}
