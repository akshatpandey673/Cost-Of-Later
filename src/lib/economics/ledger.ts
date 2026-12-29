import { prisma } from "@/lib/db";
import { DAY_MS } from "@/lib/dates";
import { simulateDelay, type ValuationInput } from "@/lib/economics/engine";
import { OPEN_STATUSES, type EconomicState } from "@/lib/types";
import { buildRankableInput, evaluateTaskRow, loadRankableRows, type TaskWithRankData } from "@/lib/priority";
import type { RankedTask } from "@/lib/ranking";

export const LATER_TAX_HORIZON_DAYS = 7;

export interface LedgerLine {
  taskId: string;
  title: string;
  category: string;
  status: string;
  economicState: EconomicState | string;
  currency: string;
  deadline: Date | null;
  overdue: boolean;
  score: number | null;
  recommendation: RankedTask["recommendation"] | null;
  reason: string | null;

  confirmedRiskMinor: number;
  probabilityWeightedRiskMinor: number;
  accruedDelayCostMinor: number;
  expectedRiskMinor: number;
  expectedUpsideMinor: number;
  expectedNetValueMinor: number;
  expectedTotalValueMinor: number;

  laterTaxMinor: number;
  penaltyCrossingMinor: number;
  extraRiskMinor: number;
  upsideLostMinor: number;
  extraCostMoneyMinor: number;
  extraEffortMinutes: number;
  extraOverheadMinutes: number;
  abandonVsNowMinor: number;
  deterioratingOpportunity: boolean;

  estimatedMinutes: number;
  totalEffortMinutes: number;
  mentalLoad: number;
  energyRequired: string | null;
  valuation: ValuationInput;
}

export interface VerifiedActuals {
  moneyMinor: number;
  timeSavedMinutes: number;
  opportunitiesUnlocked: number;
  reusableAssets: number;
  mentalLoadReduced: number;
  completionCount: number;
  partialCount: number;
  sinceDays: number;
}

export interface LedgerDimension {
  key: "money" | "time" | "opportunity" | "energy";
  label: string;
  unit: string;
  value: number;
  /** Additional cross-dimension context for display. */
  moneyMinor: number;
  timeMinutes: number;
  opportunityCount: number;
  energy: number;
  note: string;
}

export interface Ledger {
  generatedAt: string;
  horizonDays: number;
  currency: string;
  exposure: {
    confirmedRiskMinor: number;
    probabilityWeightedRiskMinor: number;
    accruedDelayCostMinor: number;
    totalExpectedRiskMinor: number;
    note: string;
  };
  laterTax: {
    horizonDays: number;
    totalMinor: number;
    perDayMinor: number;
    extraRiskMinor: number;
    penaltyCrossingMinor: number;
    upsideLostMinor: number;
    extraCostMoneyMinor: number;
    extraEffortMinutes: number;
    extraOverheadMinutes: number;
    tasksAffected: number;
    note: string;
  };
  opportunity: {
    expectedUpsideAtRiskMinor: number;
    deterioratingOpportunityMinor: number;
    deterioratingOpportunityCount: number;
    deterioratingTaskIds: string[];
    note: string;
  };
  time: {
    openEstimatedMinutes: number;
    openTotalEffortMinutes: number;
    overheadAtRiskMinutes: number;
    extraEffortNext7dMinutes: number;
    overdueTaskCount: number;
    openTaskCount: number;
  };
  energy: {
    openMentalLoad: number;
    atRiskMentalLoad: number;
    highEnergyOpenCount: number;
    openTaskCount: number;
  };
  counts: {
    open: number;
    atRisk: number;
    liability: number;
    inProgress: number;
    overdue: number;
  };
  dimensions: LedgerDimension[];
  actuals: VerifiedActuals;
  lines: LedgerLine[];
}

async function queryVerifiedActuals(userId: string, sinceDays: number, now: Date): Promise<VerifiedActuals> {
  const since = new Date(now.getTime() - sinceDays * DAY_MS);
  const records = await prisma.completionRecord.findMany({
    where: {
      userId,
      isVoided: false,
      outcome: { in: ["completed", "partially_completed"] },
      occurredAt: { gte: since }
    },
    select: {
      outcome: true,
      verifiedValueMinor: true,
      timeSavedMinutes: true,
      opportunitiesUnlocked: true,
      reusableAssets: true,
      mentalLoadReduced: true
    }
  });
  const totals = records.reduce(
    (acc, r) => {
      acc.verifiedValueMinor += r.verifiedValueMinor;
      acc.timeSavedMinutes += r.timeSavedMinutes;
      acc.opportunitiesUnlocked += r.opportunitiesUnlocked;
      acc.reusableAssets += r.reusableAssets;
      acc.mentalLoadReduced += r.mentalLoadReduced;
      if (r.outcome === "completed") acc.complete += 1;
      else acc.partial += 1;
      return acc;
    },
    { verifiedValueMinor: 0, timeSavedMinutes: 0, opportunitiesUnlocked: 0, reusableAssets: 0, mentalLoadReduced: 0, complete: 0, partial: 0 }
  );
  return {
    moneyMinor: totals.verifiedValueMinor,
    timeSavedMinutes: totals.timeSavedMinutes,
    opportunitiesUnlocked: totals.opportunitiesUnlocked,
    reusableAssets: totals.reusableAssets,
    mentalLoadReduced: totals.mentalLoadReduced,
    completionCount: totals.complete,
    partialCount: totals.partial,
    sinceDays
  };
}

export function buildLedgerLine(row: TaskWithRankData, now: Date, ranked: RankedTask | null, horizonDays: number): LedgerLine {
  const input = buildRankableInput(row);
  const v = input.valuation;
  const deadline = row.deadline;
  const base = v ? simulateDelay(v, 0, { now, deadline }) : null;
  const future = v ? simulateDelay(v, horizonDays, { now, deadline }) : null;
  const valuation: ValuationInput = v ?? {
    currency: "INR",
    confirmedPenaltyMinor: 0,
    potentialLossMinor: 0,
    lossProbability: 0,
    confirmedBenefitMinor: 0,
    potentialBenefitMinor: 0,
    successProbability: 0,
    completionCostMoneyMinor: 0,
    estimatedMinutes: null,
    timeOverheadMinutes: 0,
    mentalLoad: 0,
    energyRequired: null,
    dailyDelayCostMinor: 0,
    delayRiskProbabilityPerDay: 0,
    dailyEffortIncreaseMinutes: 0,
    delayUpsideDecayPerDay: 0,
    upsideLostAfterDeadline: false,
    confidence: 0.6
  };

  const nowSnap = base?.now;
  const after = future?.afterDelay;

  const laterTaxMinor = future?.comparison.laterTaxMinor ?? 0;
  const extraRiskMinor = future?.comparison.extraRiskMinor ?? 0;
  const upsideLostMinor = future?.comparison.upsideLostMinor ?? 0;
  const penaltyCrossingMinor = Math.max(0, (after?.confirmedPenaltyComponentMinor ?? 0) - (nowSnap?.confirmedPenaltyComponentMinor ?? 0));
  const extraEffortMinutes = future?.comparison.extraEffortMinutes ?? 0;
  const extraOverheadMinutes = future?.comparison.extraOverheadMinutes ?? 0;
  const extraCostMoneyMinor = future?.comparison.extraCostMoneyMinor ?? 0;
  const abandonVsNowMinor = future?.comparison.abandonVsNowMinor ?? 0;

  return {
    taskId: row.id,
    title: row.title,
    category: row.category,
    status: row.status,
    economicState: row.economicState,
    currency: valuation.currency,
    deadline,
    overdue: deadline !== null && deadline.getTime() < now.getTime(),
    score: ranked?.score ?? null,
    recommendation: ranked?.recommendation ?? null,
    reason: ranked?.reason ?? null,

    confirmedRiskMinor: nowSnap?.confirmedPenaltyComponentMinor ?? 0,
    probabilityWeightedRiskMinor: nowSnap?.probabilityWeightedRiskMinor ?? 0,
    accruedDelayCostMinor: nowSnap?.accruedDelayCostMinor ?? 0,
    expectedRiskMinor: nowSnap?.expectedRiskMinor ?? 0,
    expectedUpsideMinor: nowSnap?.expectedUpsideMinor ?? 0,
    expectedNetValueMinor: nowSnap?.netExpectedValueMinor ?? 0,
    expectedTotalValueMinor: nowSnap?.totalExpectedValueMinor ?? 0,

    laterTaxMinor,
    penaltyCrossingMinor,
    extraRiskMinor,
    upsideLostMinor,
    extraCostMoneyMinor,
    extraEffortMinutes,
    extraOverheadMinutes,
    abandonVsNowMinor,
    deterioratingOpportunity: upsideLostMinor > 0,

    estimatedMinutes: nowSnap?.estimatedMinutes ?? 0,
    totalEffortMinutes: nowSnap?.totalEffortMinutes ?? 0,
    mentalLoad: valuation.mentalLoad,
    energyRequired: valuation.energyRequired,
    valuation
  };
}

export async function getLedger(userId: string, now: Date = new Date(), opts: { horizonDays?: number; actualsSinceDays?: number } = {}): Promise<Ledger> {
  const horizonDays = opts.horizonDays ?? LATER_TAX_HORIZON_DAYS;
  const actualsSinceDays = opts.actualsSinceDays ?? 30;
  const { rows } = await loadRankableRows(userId);
  const openRows = rows.filter((row) => (OPEN_STATUSES as string[]).includes(row.status));

  const lines: LedgerLine[] = openRows.map((row) => {
    const ranked = evaluateTaskRow(row, now);
    return buildLedgerLine(row, now, ranked, horizonDays);
  });

  const actuals = await queryVerifiedActuals(userId, actualsSinceDays, now);

  const exposure = lines.reduce(
    (acc, line) => {
      acc.confirmedRiskMinor += line.confirmedRiskMinor;
      acc.probabilityWeightedRiskMinor += line.probabilityWeightedRiskMinor;
      acc.accruedDelayCostMinor += line.accruedDelayCostMinor;
      acc.totalExpectedRiskMinor += line.expectedRiskMinor;
      return acc;
    },
    { confirmedRiskMinor: 0, probabilityWeightedRiskMinor: 0, accruedDelayCostMinor: 0, totalExpectedRiskMinor: 0 }
  );

  const laterTaxTotals = lines.reduce(
    (acc, line) => {
      acc.totalMinor += line.laterTaxMinor;
      acc.extraRiskMinor += line.extraRiskMinor;
      acc.penaltyCrossingMinor += line.penaltyCrossingMinor;
      acc.upsideLostMinor += line.upsideLostMinor;
      acc.extraCostMoneyMinor += line.extraCostMoneyMinor;
      acc.extraEffortMinutes += line.extraEffortMinutes;
      acc.extraOverheadMinutes += line.extraOverheadMinutes;
      if (line.laterTaxMinor > 0 || line.extraEffortMinutes > 0) acc.tasksAffected += 1;
      return acc;
    },
    {
      totalMinor: 0,
      extraRiskMinor: 0,
      penaltyCrossingMinor: 0,
      upsideLostMinor: 0,
      extraCostMoneyMinor: 0,
      extraEffortMinutes: 0,
      extraOverheadMinutes: 0,
      tasksAffected: 0
    }
  );

  const deteriorating = lines.filter((line) => line.upsideLostMinor > 0);
  const opportunityUpside = lines.reduce((sum, line) => sum + line.expectedUpsideMinor, 0);
  const deterioratingOpportunityMinor = deteriorating.reduce((sum, line) => sum + line.upsideLostMinor, 0);

  const openEstimatedMinutes = lines.reduce((sum, line) => sum + line.estimatedMinutes, 0);
  const openTotalEffortMinutes = lines.reduce((sum, line) => sum + line.totalEffortMinutes, 0);
  const overheadAtRiskMinutes = lines.reduce((sum, line) => sum + line.valuation.timeOverheadMinutes, 0);
  const extraEffortNext7dMinutes = lines.reduce((sum, line) => sum + line.extraEffortMinutes, 0);
  const overdueTaskCount = lines.filter((line) => line.overdue).length;

  const openMentalLoad = lines.reduce((sum, line) => sum + line.mentalLoad, 0);
  const atRiskMentalLoad = lines.filter((line) => line.economicState === "at_risk").reduce((sum, line) => sum + line.mentalLoad, 0);
  const highEnergyOpenCount = lines.filter((line) => line.energyRequired === "high").length;

  const currency = lines[0]?.currency ?? "INR";

  const dimensions: LedgerDimension[] = [
    {
      key: "money",
      label: "Money",
      unit: "currency",
      value: exposure.totalExpectedRiskMinor,
      moneyMinor: exposure.totalExpectedRiskMinor,
      timeMinutes: 0,
      opportunityCount: 0,
      energy: 0,
      note: "Current expected exposure: confirmed penalties at risk plus probability-weighted losses and accrued delay costs."
    },
    {
      key: "time",
      label: "Time",
      unit: "minutes",
      value: openTotalEffortMinutes + extraEffortNext7dMinutes,
      moneyMinor: 0,
      timeMinutes: openTotalEffortMinutes,
      opportunityCount: 0,
      energy: extraEffortNext7dMinutes,
      note: "Estimated effort for open tasks, plus the extra effort that will be needed if everything slips another 7 days."
    },
    {
      key: "opportunity",
      label: "Opportunity",
      unit: "currency",
      value: opportunityUpside,
      moneyMinor: opportunityUpside,
      timeMinutes: 0,
      opportunityCount: lines.filter((line) => line.expectedUpsideMinor > 0).length,
      energy: 0,
      note: "Expected upside still available if open tasks are completed, and how much of it is decaying over 7 days."
    },
    {
      key: "energy",
      label: "Energy",
      unit: "mental_load",
      value: openMentalLoad,
      moneyMinor: 0,
      timeMinutes: 0,
      opportunityCount: 0,
      energy: openMentalLoad,
      note: "Open mental load reported by your current valuations. This is not converted to money."
    }
  ];

  return {
    generatedAt: now.toISOString(),
    horizonDays,
    currency,
    exposure: {
      ...exposure,
      note: "Confirmed penalties are counted only once their deadline has passed (or when no deadline is known). Potentially avoidable penalties appear under Later Tax as they approach the deadline."
    },
    laterTax: {
      horizonDays,
      totalMinor: laterTaxTotals.totalMinor,
      perDayMinor: Math.round(laterTaxTotals.totalMinor / Math.max(1, horizonDays)),
      extraRiskMinor: laterTaxTotals.extraRiskMinor,
      penaltyCrossingMinor: laterTaxTotals.penaltyCrossingMinor,
      upsideLostMinor: laterTaxTotals.upsideLostMinor,
      extraCostMoneyMinor: laterTaxTotals.extraCostMoneyMinor,
      extraEffortMinutes: laterTaxTotals.extraEffortMinutes,
      extraOverheadMinutes: laterTaxTotals.extraOverheadMinutes,
      tasksAffected: laterTaxTotals.tasksAffected,
      note: "Later Tax is the additional expected exposure created by waiting the horizon from now, using only the delay assumptions you entered. It is a projection, not a booked loss."
    },
    opportunity: {
      expectedUpsideAtRiskMinor: opportunityUpside,
      deterioratingOpportunityMinor,
      deterioratingOpportunityCount: deteriorating.length,
      deterioratingTaskIds: deteriorating.map((line) => line.taskId),
      note: "Deteriorating opportunities are open tasks whose expected upside falls over the horizon because of an explicit decay or deadline assumption."
    },
    time: {
      openEstimatedMinutes,
      openTotalEffortMinutes,
      overheadAtRiskMinutes,
      extraEffortNext7dMinutes,
      overdueTaskCount,
      openTaskCount: lines.length
    },
    energy: {
      openMentalLoad,
      atRiskMentalLoad,
      highEnergyOpenCount,
      openTaskCount: lines.length
    },
    counts: {
      open: lines.length,
      atRisk: lines.filter((line) => line.economicState === "at_risk").length,
      liability: lines.filter((line) => line.economicState === "liability").length,
      inProgress: lines.filter((line) => line.economicState === "in_progress").length,
      overdue: overdueTaskCount
    },
    dimensions,
    actuals,
    lines
  };
}
