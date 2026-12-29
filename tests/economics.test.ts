import { describe, expect, it } from "vitest";
import {
  computeSnapshot,
  defaultCompletionDividend,
  deriveEconomicState,
  energyRequiredFromMinutes,
  expectedRiskAt,
  expectedUpsideAt,
  laterTax,
  normalizeValuation,
  simulateDelay,
  urgencyFromDeadline,
  type ValuationInput
} from "@/lib/economics/engine";
import { DAY_MS } from "@/lib/dates";

const NOW = new Date("2026-01-10T09:00:00.000Z");
const DAY = DAY_MS;

function val(overrides: Partial<ValuationInput> = {}): ValuationInput {
  return normalizeValuation(overrides);
}

describe("valuation normalization and expected values", () => {
  it("clamps probabilities and rounds money to integers", () => {
    const v = val({
      lossProbability: 1.7,
      successProbability: -0.2,
      confirmedPenaltyMinor: 100.6,
      potentialLossMinor: -50,
      confidence: 2,
      mentalLoad: 140.4
    });
    expect(v.lossProbability).toBe(1);
    expect(v.successProbability).toBe(0);
    expect(v.confirmedPenaltyMinor).toBe(101);
    expect(v.potentialLossMinor).toBe(0);
    expect(v.confidence).toBe(1);
    expect(v.mentalLoad).toBe(140);
  });

  it("computes expected risk and upside from confirmed and probability-weighted parts", () => {
    const v = val({
      confirmedPenaltyMinor: 10_000,
      potentialLossMinor: 50_000,
      lossProbability: 0.2,
      confirmedBenefitMinor: 5_000,
      potentialBenefitMinor: 40_000,
      successProbability: 0.25
    });
    expect(expectedRiskAt(v)).toBe(20_000);
    expect(expectedUpsideAt(v)).toBe(15_000);
  });

  it("net expected value = upside - completion cost; total expected value = upside - risk - cost", () => {
    const v = val({
      confirmedPenaltyMinor: 10_000,
      confirmedBenefitMinor: 30_000,
      completionCostMoneyMinor: 4_000
    });
    const snap = computeSnapshot(v, 0, { now: NOW });
    expect(snap.expectedUpsideMinor).toBe(30_000);
    expect(snap.expectedRiskMinor).toBe(10_000);
    expect(snap.netExpectedValueMinor).toBe(26_000);
    expect(snap.totalExpectedValueMinor).toBe(16_000);
  });
});

describe("deadline-aware confirmed penalty", () => {
  it("defers a confirmed penalty while the deadline has not passed", () => {
    const v = val({ confirmedPenaltyMinor: 10_000 });
    const deadline = new Date(NOW.getTime() + 2 * DAY);
    const nowSnap = computeSnapshot(v, 0, { now: NOW, deadline });
    expect(nowSnap.confirmedPenaltyComponentMinor).toBe(0);
    expect(nowSnap.deferredConfirmedPenaltyMinor).toBe(10_000);
    expect(nowSnap.expectedRiskMinor).toBe(0);
  });

  it("applies the confirmed penalty once the evaluated delay crosses the deadline", () => {
    const v = val({ confirmedPenaltyMinor: 10_000 });
    const deadline = new Date(NOW.getTime() + 2 * DAY);
    const oneDay = computeSnapshot(v, 1, { now: NOW, deadline });
    const threeDays = computeSnapshot(v, 3, { now: NOW, deadline });
    expect(oneDay.confirmedPenaltyComponentMinor).toBe(0);
    expect(threeDays.confirmedPenaltyComponentMinor).toBe(10_000);
    expect(threeDays.deferredConfirmedPenaltyMinor).toBe(0);
    expect(threeDays.expectedRiskMinor).toBe(10_000);
  });

  it("applies a confirmed penalty when no deadline is known, without inventing escalation", () => {
    const v = val({ confirmedPenaltyMinor: 10_000 });
    const snap0 = computeSnapshot(v, 0, { now: NOW, deadline: null });
    const snap5 = computeSnapshot(v, 5, { now: NOW, deadline: null });
    expect(snap0.confirmedPenaltyComponentMinor).toBe(10_000);
    expect(snap5.confirmedPenaltyComponentMinor).toBe(10_000);
    expect(snap5.expectedRiskMinor).toBe(10_000);
    expect(snap5.expectedRiskMinor).toBe(snap0.expectedRiskMinor);
  });

  it("has zero Later Tax when the user has entered no delay assumptions and the deadline is not crossed", () => {
    const v = val({ confirmedPenaltyMinor: 10_000, confirmedBenefitMinor: 5_000 });
    const deadline = new Date(NOW.getTime() + 30 * DAY);
    expect(laterTax(v, 7, { now: NOW, deadline })).toBe(0);
    const sim = simulateDelay(v, 7, { now: NOW, deadline });
    expect(sim.comparison.delayingHelpsFinancially).toBe(false);
  });
});

describe("delay assumptions and Later Tax", () => {
  it("accrues daily delay cost, increases loss probability and decays upside", () => {
    const v = val({
      potentialLossMinor: 100_000,
      lossProbability: 0.1,
      delayRiskProbabilityPerDay: 0.1,
      potentialBenefitMinor: 100_000,
      successProbability: 0.5,
      delayUpsideDecayPerDay: 0.1,
      dailyDelayCostMinor: 1_000,
      estimatedMinutes: 60,
      timeOverheadMinutes: 5,
      dailyEffortIncreaseMinutes: 10,
      completionCostMoneyMinor: 2_000
    });
    const sim = simulateDelay(v, 2, { now: NOW, deadline: null });
    const after = sim.afterDelay;

    // loss probability 0.1 + 0.1*2 = 0.3 -> 30,000; plus accrued delay cost 2,000
    expect(after.effectiveLossProbability).toBeCloseTo(0.3, 10);
    expect(after.probabilityWeightedRiskMinor).toBe(30_000);
    expect(after.accruedDelayCostMinor).toBe(2_000);
    // upside: 0.5 * 0.9^2 = 0.405 -> 40,500
    expect(after.effectiveSuccessProbability).toBeCloseTo(0.405, 10);
    expect(after.expectedUpsideMinor).toBe(40_500);
    // effort: 60 + 10*2 + 5*2 = 90
    expect(after.totalEffortMinutes).toBe(90);
    expect(after.netExpectedValueMinor).toBe(38_500);
    expect(after.totalExpectedValueMinor).toBe(38_500 - 30_000 - 2_000);

    // baseline now: risk = 10,000 (prob loss) ; upside = 50,000 ; totalEV = 50,000-10,000-2,000 = 38,000
    expect(sim.now.expectedRiskMinor).toBe(10_000);
    expect(sim.now.expectedUpsideMinor).toBe(50_000);
    expect(sim.comparison.delayExposureMinor).toBe(38_000 - 6_500);
    expect(sim.comparison.laterTaxMinor).toBe(31_500);
    expect(sim.comparison.extraRiskMinor).toBe(22_000);
    expect(sim.comparison.upsideLostMinor).toBe(9_500);
    expect(sim.comparison.extraEffortMinutes).toBe(30);
    expect(sim.comparison.delayingHelpsFinancially).toBe(false);
  });

  it("expires potential upside after the deadline when upsideLostAfterDeadline is set", () => {
    const v = val({
      potentialBenefitMinor: 100_000,
      successProbability: 0.5,
      upsideLostAfterDeadline: true
    });
    const deadline = new Date(NOW.getTime() + 2 * DAY);
    const before = computeSnapshot(v, 1, { now: NOW, deadline });
    const after = computeSnapshot(v, 3, { now: NOW, deadline });
    expect(before.upsideExpired).toBe(false);
    expect(before.expectedUpsideMinor).toBe(50_000);
    expect(after.upsideExpired).toBe(true);
    expect(after.expectedUpsideMinor).toBe(0);
  });

  it("Later Tax for a confirmed penalty is the penalty crossing the deadline, capped at zero", () => {
    const v = val({ confirmedPenaltyMinor: 20_000, confirmedBenefitMinor: 5_000 });
    const deadline = new Date(NOW.getTime() + 4 * DAY);
    const sim = simulateDelay(v, 7, { now: NOW, deadline });
    expect(sim.now.confirmedPenaltyComponentMinor).toBe(0);
    expect(sim.afterDelay.confirmedPenaltyComponentMinor).toBe(20_000);
    expect(sim.comparison.extraRiskMinor).toBe(20_000);
    // Upside (confirmed benefit) does not decay by default, so the exposure equals the crossing penalty.
    expect(sim.comparison.laterTaxMinor).toBe(20_000);
    expect(sim.comparison.delayExposureMinor).toBe(20_000);
  });

  it("abandoning keeps confirmed and probability-weighted exposure and forfeits upside", () => {
    const v = val({
      confirmedPenaltyMinor: 10_000,
      potentialLossMinor: 50_000,
      lossProbability: 0.2,
      confirmedBenefitMinor: 7_000,
      completionCostMoneyMinor: 1_000,
      estimatedMinutes: 30
    });
    const deadline = new Date(NOW.getTime() + 5 * DAY);
    const sim = simulateDelay(v, 0, { now: NOW, deadline });
    expect(sim.now.expectedRiskMinor).toBe(10_000);
    expect(sim.now.expectedUpsideMinor).toBe(7_000);
    expect(sim.now.totalExpectedValueMinor).toBe(-4_000);
    expect(sim.abandon.expectedRiskMinor).toBe(20_000);
    expect(sim.abandon.expectedUpsideMinor).toBe(0);
    expect(sim.abandon.totalExpectedValueMinor).toBe(-20_000);
    expect(sim.abandon.effortMinutesSaved).toBe(30);
    expect(sim.comparison.abandonVsNowMinor).toBe(-16_000);
  });

  it("a zero-day delay is the baseline with zero exposure", () => {
    const v = val({ confirmedPenaltyMinor: 5_000, dailyDelayCostMinor: 500, delayUpsideDecayPerDay: 0.2, successProbability: 1, potentialBenefitMinor: 50_000 });
    const sim = simulateDelay(v, 0, { now: NOW, deadline: null });
    expect(sim.comparison.delayExposureMinor).toBe(0);
    expect(sim.comparison.laterTaxMinor).toBe(0);
    expect(sim.afterDelay.totalExpectedValueMinor).toBe(sim.now.totalExpectedValueMinor);
  });
});

describe("urgency, economic state and completion defaults", () => {
  it("maps urgency overrides 1..5 and deadline proximity buckets", () => {
    expect(urgencyFromDeadline(null, NOW)).toBe(15);
    expect(urgencyFromDeadline(null, NOW, 5)).toBe(95);
    expect(urgencyFromDeadline(null, NOW, 1)).toBe(10);
    expect(urgencyFromDeadline(new Date(NOW.getTime() - 1), NOW)).toBe(100);
    expect(urgencyFromDeadline(new Date(NOW.getTime() + 10 * 60 * 60 * 1000), NOW)).toBe(90);
    expect(urgencyFromDeadline(new Date(NOW.getTime() + 2 * DAY), NOW)).toBe(75);
    expect(urgencyFromDeadline(new Date(NOW.getTime() + 6 * DAY), NOW)).toBe(55);
    expect(urgencyFromDeadline(new Date(NOW.getTime() + 12 * DAY), NOW)).toBe(35);
    expect(urgencyFromDeadline(new Date(NOW.getTime() + 20 * DAY), NOW)).toBe(20);
    expect(urgencyFromDeadline(new Date(NOW.getTime() + 60 * DAY), NOW)).toBe(10);
  });

  it("derives energy from estimated minutes", () => {
    expect(energyRequiredFromMinutes(null)).toBe("medium");
    expect(energyRequiredFromMinutes(15)).toBe("low");
    expect(energyRequiredFromMinutes(45)).toBe("medium");
    expect(energyRequiredFromMinutes(120)).toBe("high");
  });

  it("derives economic state from status, deadline and risk", () => {
    expect(deriveEconomicState({ status: "abandoned", now: NOW })).toBe("written_off");
    expect(deriveEconomicState({ status: "completed", now: NOW })).toBe("asset");
    expect(deriveEconomicState({ status: "in_progress", now: NOW })).toBe("in_progress");
    expect(deriveEconomicState({ status: "open", now: NOW })).toBe("liability");
    expect(deriveEconomicState({ status: "open", valuation: val({ mentalLoad: 80 }), now: NOW })).toBe("liability");

    const calm = val({ mentalLoad: 20 });
    expect(deriveEconomicState({ status: "open", deadline: new Date(NOW.getTime() - DAY), valuation: calm, now: NOW })).toBe("at_risk");
    expect(deriveEconomicState({ status: "open", deadline: new Date(NOW.getTime() + DAY), valuation: calm, now: NOW })).toBe("at_risk");
    expect(deriveEconomicState({ status: "open", deadline: new Date(NOW.getTime() + 20 * DAY), valuation: calm, now: NOW })).toBe("liability");
    expect(deriveEconomicState({ status: "open", deadline: new Date(NOW.getTime() + 20 * DAY), postponeCount: 3, valuation: calm, now: NOW })).toBe("at_risk");
    expect(
      deriveEconomicState({
        status: "open",
        deadline: new Date(NOW.getTime() + 20 * DAY),
        valuation: val({ lossProbability: 0.6, potentialLossMinor: 10_000 }),
        now: NOW
      })
    ).toBe("at_risk");
  });

  it("uses confirmed benefit + confirmed penalty as default verified value", () => {
    const v = val({
      confirmedBenefitMinor: 5_000,
      confirmedPenaltyMinor: 10_000,
      timeOverheadMinutes: 15,
      mentalLoad: 40
    });
    const dividend = defaultCompletionDividend(v, { newlyUnlockedDependents: 2, acceptedDeliverables: 1 });
    expect(dividend).toEqual({
      verifiedValueMinor: 15_000,
      timeSavedMinutes: 15,
      opportunitiesUnlocked: 2,
      reusableAssets: 1,
      mentalLoadReduced: 40
    });
    expect(defaultCompletionDividend(null)).toEqual({
      verifiedValueMinor: 0,
      timeSavedMinutes: 0,
      opportunitiesUnlocked: 0,
      reusableAssets: 0,
      mentalLoadReduced: 0
    });
  });
});
