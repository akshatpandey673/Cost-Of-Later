import { describe, expect, it } from "vitest";
import {
  RANK_DELAY_HORIZON_DAYS,
  RANK_WEIGHTS,
  daysToDeadline,
  effortScore,
  evaluateTask,
  leverageScore,
  moneyScore,
  rankTasks,
  type RankableTaskInput
} from "@/lib/ranking";
import { normalizeValuation, type ValuationInput } from "@/lib/economics/engine";

const NOW = new Date("2026-01-10T09:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;

function valuation(overrides: Partial<ValuationInput> = {}): ValuationInput {
  return normalizeValuation(overrides);
}

function task(overrides: Partial<RankableTaskInput> = {}): RankableTaskInput {
  return {
    id: "task-1",
    title: "Follow up with client",
    category: "business_professional",
    status: "open",
    deadline: new Date(NOW.getTime() + 12 * 60 * 60 * 1000),
    estimatedMinutes: 30,
    valuation: valuation({
      potentialBenefitMinor: 500_000,
      successProbability: 0.6,
      dailyDelayCostMinor: 5_000,
      confidence: 0.8
    }),
    ...overrides
  };
}

describe("score helpers", () => {
  it("weights sum to 1", () => {
    const sum = Object.values(RANK_WEIGHTS).reduce((a, b) => a + b, 0);
    expect(sum).toBeCloseTo(1, 10);
    expect(RANK_DELAY_HORIZON_DAYS).toBe(3);
  });

  it("moneyScore is monotonic, zero for non-positive and bounded", () => {
    expect(moneyScore(0)).toBe(0);
    expect(moneyScore(-500)).toBe(0);
    expect(moneyScore(100)).toBeGreaterThan(0);
    expect(moneyScore(10_000)).toBeGreaterThan(moneyScore(1_000));
    expect(moneyScore(10_000_000_000)).toBeLessThanOrEqual(100);
    expect(moneyScore(Number.MAX_SAFE_INTEGER)).toBe(100);
  });

  it("effortScore gives higher scores to shorter tasks and caps at 0/100", () => {
    expect(effortScore(0)).toBe(100);
    expect(effortScore(null)).toBe(40);
    expect(effortScore(undefined)).toBe(40);
    expect(effortScore(60)).toBeGreaterThan(effortScore(180));
    expect(effortScore(10_000)).toBe(0);
  });

  it("leverageScore requires dependents and is capped", () => {
    expect(leverageScore(0, 1_000_000)).toBe(0);
    expect(leverageScore(1, 0)).toBe(35);
    expect(leverageScore(1, 1_000_000)).toBeGreaterThan(35);
    expect(leverageScore(10, 100_000_000)).toBe(100);
  });

  it("daysToDeadline rounds up and returns null when unknown", () => {
    expect(daysToDeadline(null, NOW)).toBeNull();
    expect(daysToDeadline(new Date(NOW.getTime() + 2.2 * DAY), NOW)).toBe(3);
    expect(daysToDeadline(new Date(NOW.getTime() - 0.5 * DAY), NOW)).toBe(0);
  });
});

describe("evaluateTask", () => {
  it("returns null for completed and abandoned tasks", () => {
    expect(evaluateTask(task({ status: "completed" }), NOW)).toBeNull();
    expect(evaluateTask(task({ status: "abandoned" }), NOW)).toBeNull();
  });

  it("scores a high-value urgent task as do_next with Later Tax from delay risk", () => {
    const result = evaluateTask(task(), NOW);
    expect(result).not.toBeNull();
    const ranked = result!;
    expect(ranked.taskId).toBe("task-1");
    expect(ranked.score).toBeGreaterThanOrEqual(45);
    expect(ranked.recommendation).toBe("do_next");
    expect(ranked.overridden).toBe(false);
    expect(ranked.laterTaxMinor).toBeGreaterThan(0);
    expect(ranked.expectedNetValueMinor).toBe(300_000);
    expect(ranked.expectedUpsideMinor).toBe(300_000);
    expect(ranked.breakdown.actionabilityMultiplier).toBe(1);
    expect(ranked.reason).toContain("urgency");
    expect(ranked.delayConsequence.text).toContain(`${RANK_DELAY_HORIZON_DAYS} days`);
  });

  it("uses the confirmed penalty that crosses the deadline as delay risk", () => {
    const ranked = evaluateTask(
      task({
        estimatedMinutes: 120,
        deadline: new Date(NOW.getTime() + 1 * DAY),
        valuation: valuation({ confirmedPenaltyMinor: 10_000, confidence: 0.9 })
      }),
      NOW
    )!;
    expect(ranked.laterTaxMinor).toBe(10_000);
    expect(ranked.delayConsequence.moneyMinor).toBe(10_000);
  });

  it("halves the score for blocked and waiting tasks and recommends unblocking", () => {
    const open = evaluateTask(task(), NOW)!;
    const blocked = evaluateTask(task({ status: "blocked" }), NOW)!;
    const waiting = evaluateTask(task({ status: "waiting" }), NOW)!;
    expect(blocked.breakdown.actionabilityMultiplier).toBe(0.5);
    expect(blocked.computedScore).toBeCloseTo(open.computedScore * 0.5, 1);
    expect(waiting.computedScore).toBeCloseTo(open.computedScore * 0.5, 1);
    expect(blocked.recommendation).toBe("unblock");
    expect(waiting.recommendation).toBe("unblock");
    expect(blocked.reason).toContain("score reduced because the task is blocked");
    expect(waiting.reason).toContain("waiting on someone else");
  });

  it("applies a 0.65 multiplier for unresolved dependencies", () => {
    const open = evaluateTask(task(), NOW)!;
    const blockedByDeps = evaluateTask(task({ unresolvedDependencies: 2 }), NOW)!;
    expect(blockedByDeps.breakdown.actionabilityMultiplier).toBe(0.65);
    expect(blockedByDeps.computedScore).toBeCloseTo(open.computedScore * 0.65, 1);
    expect(blockedByDeps.recommendation).toBe("unblock");
    expect(blockedByDeps.reason).toContain("2 prerequisite task(s) are unfinished");
  });

  it("lets a manual override replace the displayed score without hiding the computed score", () => {
    const base = evaluateTask(task(), NOW)!;
    const overridden = evaluateTask(task({ overrideScore: 5, overrideReason: "Wait for client reply" }), NOW)!;
    expect(overridden.overridden).toBe(true);
    expect(overridden.score).toBe(5);
    expect(overridden.computedScore).toBe(base.computedScore);
    expect(overridden.reason).toContain("manual priority override 5");
    expect(overridden.reason).toContain("reason: Wait for client reply");
  });

  it("clamps an override into 0..100", () => {
    expect(evaluateTask(task({ overrideScore: 250 }), NOW)!.score).toBe(100);
    expect(evaluateTask(task({ overrideScore: -10 }), NOW)!.score).toBe(0);
  });

  it("recommends reconsidering a low-score, negative-value, repeatedly postponed task", () => {
    const input = task({
      estimatedMinutes: 600,
      deadline: null,
      postponeCount: 2,
      valuation: valuation({ completionCostMoneyMinor: 1_000_000, confidence: 0 })
    });
    const ranked = evaluateTask(input, NOW)!;
    expect(ranked.expectedNetValueMinor).toBeLessThan(0);
    expect(ranked.computedScore).toBeLessThan(20);
    expect(ranked.recommendation).toBe("reconsider");

    const notYet = evaluateTask({ ...input, postponeCount: 1 }, NOW)!;
    expect(notYet.recommendation).toBe("schedule");
  });

  it("includes leverage from dependent tasks in the score and reason", () => {
    const without = evaluateTask(task(), NOW)!;
    const withDeps = evaluateTask(task({ dependentsCount: 2, dependentsUnlockValueMinor: 200_000 }), NOW)!;
    expect(withDeps.score).toBeGreaterThan(without.score);
    expect(withDeps.breakdown.leverage).toBeGreaterThan(0);
    expect(withDeps.reason).toContain("unlocks 2 dependent task(s)");
  });

  it("does not mutate its input", () => {
    const input = task();
    const snapshot = JSON.stringify(input);
    evaluateTask(input, NOW);
    expect(JSON.stringify(input)).toBe(snapshot);
  });
});

describe("rankTasks", () => {
  it("skips closed tasks, sorts by displayed score then urgency, and assigns ranks", () => {
    const ranked = rankTasks(
      [
        task({ id: "low", overrideScore: 10 }),
        task({ id: "closed", status: "completed" }),
        task({ id: "high", overrideScore: 80, deadline: new Date(NOW.getTime() - DAY) }),
        task({ id: "mid", overrideScore: 40 })
      ],
      NOW
    );
    expect(ranked.map((r) => r.taskId)).toEqual(["high", "mid", "low"]);
    expect(ranked.map((r) => r.rank)).toEqual([1, 2, 3]);
    expect(ranked[0].score).toBe(80);
  });

  it("breaks score ties by urgency, then net value, then deadline, then id", () => {
    const ranked = rankTasks(
      [
        task({ id: "b", overrideScore: 50, deadline: new Date(NOW.getTime() + 10 * DAY) }),
        task({ id: "a", overrideScore: 50, deadline: new Date(NOW.getTime() + 10 * DAY) }),
        task({ id: "urgent", overrideScore: 50, deadline: new Date(NOW.getTime() - DAY) })
      ],
      NOW
    );
    expect(ranked[0].taskId).toBe("urgent");
    expect(ranked.slice(1).map((r) => r.taskId)).toEqual(["a", "b"]);
  });
});
