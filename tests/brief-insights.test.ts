import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { ensureDefaultUser, type CurrentUser } from "@/lib/auth";
import { generateDailyBrief, firstActionPreview } from "@/lib/brief/service";
import { getInsights } from "@/lib/insights/service";
import { getLedger } from "@/lib/economics/ledger";
import { createTask, recordOutcome } from "@/lib/tasks/service";
import { createReminder } from "@/lib/reminders";
import { updateSettings } from "@/lib/settings";
import { formatMoney } from "@/lib/money";
import { chatCompletion, FIXED_NOW, daysAfter, jsonResponse, parseJsonBody, stubFetch } from "./helpers";

function enableLlm(): void {
  process.env.SARVAM_API_KEY = "test-key";
  process.env.SARVAM_ENABLE_LLM = "true";
  process.env.SARVAM_ENABLE_PRISM = "true";
  process.env.SARVAM_ENABLE_SPEECH = "true";
  process.env.SARVAM_ENABLE_DOCUMENT_AI = "true";
  process.env.SARVAM_ENABLE_TTS = "true";
  process.env.SARVAM_MAX_ATTEMPTS = "3";
  process.env.SARVAM_RETRY_BASE_MS = "0";
}

describe("Daily brief", () => {
  let user: CurrentUser;
  beforeEach(async () => {
    user = await ensureDefaultUser();
    process.env.SARVAM_API_KEY = "";
  });

  it("returns an empty brief with a deterministic local narrative when there are no tasks", async () => {
    const brief = await generateDailyBrief(user.id, { mode: "standard", includeNarration: true }, FIXED_NOW);

    expect(brief.mode).toBe("standard");
    expect(brief.dayKey).toBe("2026-01-10");
    expect(brief.date).toBe("2026-01-10");
    expect(brief.generatedAt).toBe(FIXED_NOW.toISOString());
    expect(brief.currency).toBe("INR");
    expect(brief.budget).toMatchObject({
      availableMinutes: 60,
      energy: "medium",
      recordId: brief.budgetRecord.id,
      topPickMinutes: null,
      topPickFitsBudget: false
    });
    expect(brief.budgetRecord).toMatchObject({ dayKey: "2026-01-10", availableMinutes: 60, energyLevel: "medium" });
    expect(brief.budgetRecord.date.toISOString()).toBe("2026-01-10T00:00:00.000Z");

    expect(brief.counts).toEqual({ open: 0, atRisk: 0, overdue: 0, dueWithin3Days: 0, reconsider: 0 });
    expect(brief.highestValue).toBeNull();
    expect(brief.quickWin).toBeNull();
    expect(brief.timeSensitive).toBeNull();
    expect(brief.reconsider).toEqual([]);
    expect(brief.tenMinuteRescue).toBeNull();
    expect(brief.topTasks).toEqual([]);
    expect(brief.laterTax).toEqual({
      horizonDays: 7,
      totalMinor: 0,
      perDayMinor: 0,
      upsideLostMinor: 0,
      extraEffortMinutes: 0,
      tasksAffected: 0
    });
    expect(brief.exposure).toEqual({ confirmedRiskMinor: 0, probabilityWeightedRiskMinor: 0, totalExpectedRiskMinor: 0 });
    expect(brief.actuals).toEqual({ moneyMinor: 0, timeSavedMinutes: 0, completionCount: 0, partialCount: 0 });
    expect(brief.reminders).toEqual([]);

    expect(brief.narrative).toBe(
      "Good morning, Local User. You have 60 focused minutes today and your energy is medium. There are no open tasks. Capture anything on your mind or enjoy the clear space."
    );
    expect(brief.narration).toEqual({ text: brief.narrative, source: "local", model: null });
    expect(brief.notes).toEqual(["Sarvam LLM is not configured or is disabled; the brief narration is generated locally."]);

    const rows = await prisma.dailyBudget.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: brief.budget.recordId, dayKey: "2026-01-10", availableMinutes: 60, energyLevel: "medium" });
  });

  it("upserts a single daily budget per day and keeps a separate row for another date", async () => {
    const first = await generateDailyBrief(user.id, { mode: "standard", includeNarration: false }, FIXED_NOW);
    expect(first.notes).toEqual([]);
    expect(first.narration.source).toBe("local");

    const second = await generateDailyBrief(user.id, { mode: "ten_minute", availableMinutes: 25, energy: "low", includeNarration: false }, FIXED_NOW);
    expect(second.budget.recordId).toBe(first.budget.recordId);
    expect(second.budget.availableMinutes).toBe(25);
    expect(second.budget.energy).toBe("low");
    expect(await prisma.dailyBudget.count()).toBe(1);
    const updated = await prisma.dailyBudget.findUniqueOrThrow({ where: { userId_dayKey: { userId: user.id, dayKey: "2026-01-10" } } });
    expect(updated.availableMinutes).toBe(25);
    expect(updated.energyLevel).toBe("low");

    const otherDay = await generateDailyBrief(user.id, { mode: "standard", date: "2026-01-05", includeNarration: false }, FIXED_NOW);
    expect(otherDay.dayKey).toBe("2026-01-05");
    expect(otherDay.date).toBe("2026-01-05");
    expect(otherDay.budgetRecord.date.toISOString()).toBe("2026-01-05T00:00:00.000Z");
    expect(otherDay.budget.recordId).not.toBe(first.budget.recordId);
    expect(await prisma.dailyBudget.count()).toBe(2);
  });

  it("ranks the highest value task, quick win, time-sensitive item, reconsider list, and 10-minute rescue", async () => {
    const bill = await createTask(
      user.id,
      {
        title: "Pay electricity bill",
        category: "finance_bills",
        deadline: "2026-01-11",
        estimatedMinutes: 10,
        valuation: { confirmedPenaltyMinor: 50_000, dailyDelayCostMinor: 1_000 }
      },
      { now: FIXED_NOW }
    );
    const passport = await createTask(
      user.id,
      {
        title: "Renew passport",
        category: "career",
        deadline: "2026-01-10T20:00:00.000Z",
        estimatedMinutes: 20,
        valuation: { confirmedPenaltyMinor: 200_000, potentialBenefitMinor: 500_000, successProbability: 0.5 }
      },
      { now: FIXED_NOW }
    );
    const oldBook = await createTask(
      user.id,
      { title: "Read old book", category: "other", estimatedMinutes: 120, valuation: { completionCostMoneyMinor: 100_000 } },
      { now: FIXED_NOW }
    );
    await recordOutcome(user.id, oldBook.id, { outcome: "rescheduled", postponeDays: 10 }, FIXED_NOW);
    await recordOutcome(user.id, oldBook.id, { outcome: "rescheduled", postponeDays: 10 }, FIXED_NOW);
    const quickWin = await createTask(
      user.id,
      {
        title: "Quick win task",
        category: "other",
        deadline: "2026-03-01",
        estimatedMinutes: 5,
        valuation: { confirmedBenefitMinor: 100_000 }
      },
      { now: FIXED_NOW }
    );

    const brief = await generateDailyBrief(user.id, { mode: "standard", includeNarration: true }, FIXED_NOW);

    expect(brief.highestValue?.taskId).toBe(passport.id);
    expect(brief.highestValue?.title).toBe("Renew passport");
    expect(brief.highestValue?.rank).toBe(1);
    expect(brief.highestValue?.recommendation).toBe("do_next");
    expect(brief.highestValue?.score ?? 0).toBeGreaterThanOrEqual(45);
    expect(brief.quickWin?.taskId).toBe(bill.id);
    expect(brief.timeSensitive?.taskId).toBe(bill.id);
    expect(brief.reconsider.map((t) => t.taskId)).toEqual([oldBook.id]);
    expect(brief.reconsider[0].recommendation).toBe("reconsider");
    expect(brief.tenMinuteRescue?.taskId).toBe(quickWin.id);
    expect(brief.tenMinuteRescue?.windowMinutes).toBe(10);
    expect(brief.tenMinuteRescue?.steps.length ?? 0).toBeGreaterThan(0);
    for (const step of brief.tenMinuteRescue!.steps) expect(step.minutes).toBeGreaterThanOrEqual(1);
    expect(brief.tenMinuteRescue!.steps.reduce((sum, s) => sum + s.minutes, 0)).toBeLessThanOrEqual(10);

    expect(brief.topTasks.map((t) => t.taskId)).toEqual([passport.id, bill.id, quickWin.id, oldBook.id]);
    expect(brief.topTasks.every((t) => t.firstAction.length > 0 && t.firstActionMinutes > 0)).toBe(true);

    expect(brief.budget).toMatchObject({
      availableMinutes: 60,
      energy: "medium",
      topPickMinutes: 20,
      topPickFitsBudget: true
    });
    expect(brief.counts).toEqual({ open: 4, atRisk: 2, overdue: 0, dueWithin3Days: 2, reconsider: 1 });

    // Later Tax projections: bill (penalty + 7 days of delay cost) + passport (penalty crossed).
    expect(brief.laterTax.horizonDays).toBe(7);
    expect(brief.laterTax.totalMinor).toBe(57_000 + 200_000);
    expect(brief.laterTax.perDayMinor).toBe(Math.round(257_000 / 7));
    expect(brief.laterTax.tasksAffected).toBe(2);
    expect(brief.laterTax.upsideLostMinor).toBe(0);
    expect(brief.laterTax.extraEffortMinutes).toBe(0);
    // Per-task ranking uses a 3-day delay horizon, while the brief Later Tax uses the 7-day horizon.
    expect(brief.topTasks.find((t) => t.taskId === bill.id)?.laterTaxMinor).toBe(53_000);
    expect(brief.topTasks.find((t) => t.taskId === passport.id)?.laterTaxMinor).toBe(200_000);
    expect(brief.laterTax.totalMinor).toBe(257_000);

    // Confirmed penalties are still avoidable at "now", so current exposure is zero.
    expect(brief.exposure).toEqual({ confirmedRiskMinor: 0, probabilityWeightedRiskMinor: 0, totalExpectedRiskMinor: 0 });
    expect(brief.topTasks.reduce((sum, t) => sum + t.expectedRiskMinor, 0)).toBe(0);

    expect(brief.reminders).toHaveLength(1);
    expect(brief.reminders[0]).toMatchObject({ message: "Deadline: Renew passport", state: "upcoming", taskId: passport.id });

    // Deterministic narrative with no Sarvam configured.
    expect(brief.currency).toBe("INR");
    expect(brief.narration.source).toBe("local");
    expect(brief.narration.text).toBe(brief.narrative);
    expect(brief.notes).toEqual(["Sarvam LLM is not configured or is disabled; the brief narration is generated locally."]);
    const n = brief.narrative;
    expect(n).toContain("Good morning, Local User. You have 60 focused minutes today and your energy is medium.");
    expect(n).toContain('Your highest value next task is "Renew passport" with a priority score of');
    expect(n).toContain("A quick win is");
    expect(n).toContain('The most time sensitive item is "Pay electricity bill".');
    expect(n).toContain(
      `If nothing changes, waiting seven days is estimated to add ${formatMoney(257_000, "INR")} of expected exposure across 2 tasks, about ${formatMoney(
        Math.round(257_000 / 7),
        "INR"
      )} per day.`
    );
    expect(n).toContain('Consider writing off or re-scoping: "Read old book".');
    expect(n).toContain('If you only have ten minutes, make progress on "Quick win task".');
    expect(n.endsWith("Start with the first action, not the whole task. You can stop after one step.")).toBe(true);

    // Ten-minute mode rescues with the same task and updates the budget row in place.
    const rescueBrief = await generateDailyBrief(
      user.id,
      { mode: "ten_minute", availableMinutes: 10, energy: "low", includeNarration: true },
      FIXED_NOW
    );
    expect(rescueBrief.mode).toBe("ten_minute");
    expect(rescueBrief.budget.recordId).toBe(brief.budget.recordId);
    expect(rescueBrief.budget.availableMinutes).toBe(10);
    expect(rescueBrief.budget.energy).toBe("low");
    expect(rescueBrief.tenMinuteRescue?.taskId).toBe(quickWin.id);
    expect(rescueBrief.tenMinuteRescue?.windowMinutes).toBe(10);
    expect(rescueBrief.narrative).toContain('For a ten minute rescue, start with "Quick win task"');
    expect(rescueBrief.narrative).not.toContain("Your highest value next task");
    expect(rescueBrief.narration.source).toBe("local");
    expect(await prisma.dailyBudget.count()).toBe(1);
  });

  it("uses the configured currency in narrative formatting", async () => {
    await updateSettings(user.id, { currency: "USD" });
    await createTask(
      user.id,
      {
        title: "Pay hostel fee",
        deadline: "2026-01-11",
        valuation: { confirmedPenaltyMinor: 10_000, dailyDelayCostMinor: 500 }
      },
      { now: FIXED_NOW }
    );
    const brief = await generateDailyBrief(user.id, { mode: "standard", includeNarration: false }, FIXED_NOW);
    expect(brief.currency).toBe("USD");
    expect(brief.laterTax.totalMinor).toBe(13_500);
    expect(brief.laterTax.tasksAffected).toBe(1);
    expect(brief.narrative).toContain(
      `waiting seven days is estimated to add ${formatMoney(13_500, "USD")} of expected exposure across 1 task, about ${formatMoney(
        Math.round(13_500 / 7),
        "USD"
      )} per day.`
    );
  });

  it("delivers due reminders once, lists upcoming reminders within 24 hours, and leaves far reminders alone", async () => {
    const task = await createTask(user.id, { title: "Reminder target" }, { now: FIXED_NOW });
    const past = await createReminder(user.id, { type: "custom", message: "Past reminder", remindAt: "2026-01-10T08:00:00.000Z" }, task.id);
    const soon = await createReminder(user.id, { type: "custom", message: "Soon reminder", remindAt: "2026-01-10T15:00:00.000Z" }, task.id);
    const far = await createReminder(user.id, { type: "custom", message: "Far reminder", remindAt: "2026-01-12T08:00:00.000Z" }, task.id);

    const brief = await generateDailyBrief(user.id, { mode: "standard", includeNarration: false }, FIXED_NOW);
    expect(brief.reminders).toHaveLength(2);
    expect(brief.reminders[0]).toMatchObject({ id: past.id, message: "Past reminder", state: "due_now", taskId: task.id });
    expect(brief.reminders[1]).toMatchObject({ id: soon.id, message: "Soon reminder", state: "upcoming", taskId: task.id });

    const rows = await prisma.reminder.findMany({ orderBy: { remindAt: "asc" } });
    expect(rows.map((r) => r.id)).toEqual([past.id, soon.id, far.id]);
    expect(rows[0].status).toBe("sent");
    expect(rows[0].sentAt?.toISOString()).toBe(FIXED_NOW.toISOString());
    expect(rows[1].status).toBe("scheduled");
    expect(rows[2].status).toBe("scheduled");

    const events = await prisma.taskEvent.findMany({ where: { taskId: task.id, type: "reminder_sent" } });
    expect(events).toHaveLength(1);
    expect(events[0].message).toBe("Past reminder");

    const second = await generateDailyBrief(user.id, { mode: "standard", includeNarration: false }, FIXED_NOW);
    expect(second.reminders.map((r) => r.id)).toEqual([soon.id]);
    expect(await prisma.taskEvent.count({ where: { taskId: task.id, type: "reminder_sent" } })).toBe(1);
  });

  it("uses Sarvam narration when the LLM is configured and logs the analysis", async () => {
    enableLlm();
    await createTask(
      user.id,
      {
        title: "Pay electricity bill",
        deadline: "2026-01-12",
        estimatedMinutes: 10,
        valuation: { confirmedPenaltyMinor: 20_000, dailyDelayCostMinor: 1_000 }
      },
      { now: FIXED_NOW }
    );
    const fetchMock = stubFetch(() => jsonResponse(chatCompletion(JSON.stringify({ narration: "Sarvam narration: start with the electricity bill." }))));

    const brief = await generateDailyBrief(user.id, { mode: "standard", includeNarration: true }, FIXED_NOW);

    expect(brief.narration).toEqual({
      text: "Sarvam narration: start with the electricity bill.",
      source: "sarvam",
      model: "sarvam-105b"
    });
    expect(brief.narrative).toContain('Your highest value next task is "Pay electricity bill"');
    expect(brief.notes).toEqual([]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.sarvam.ai/v2/chat/completions");
    const body = parseJsonBody(init);
    expect(body.model).toBe("sarvam-105b");
    expect(body.reasoning_effort).toBeNull();
    const messages = body.messages as { role: string; content: string }[];
    expect(messages[0].role).toBe("system");
    expect(messages[1].content).toContain("deterministicNarrative");
    expect(messages[1].content).toContain("Pay electricity bill");

    const analyses = await prisma.aIAnalysis.findMany({ where: { kind: "brief_narration" } });
    expect(analyses).toHaveLength(1);
    expect(analyses[0]).toMatchObject({
      taskId: null,
      status: "ok",
      model: "sarvam-105b",
      inputHash: "2026-01-10",
      tokensIn: 120,
      tokensOut: 45
    });
    expect(JSON.parse(analyses[0].outputJson ?? "null")).toEqual({ narration: "Sarvam narration: start with the electricity bill." });

    // Narration can be switched off, which skips the LLM and returns the deterministic text.
    const quiet = await generateDailyBrief(user.id, { mode: "standard", includeNarration: false }, FIXED_NOW);
    expect(quiet.narration).toEqual({ text: quiet.narrative, source: "local", model: null });
    expect(quiet.notes).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("falls back to the local narration, records an error analysis row, and explains the failure when Sarvam narration fails", async () => {
    enableLlm();
    await createTask(
      user.id,
      { title: "Pay electricity bill", deadline: "2026-01-12", valuation: { confirmedPenaltyMinor: 20_000 } },
      { now: FIXED_NOW }
    );
    stubFetch(() => jsonResponse(chatCompletion("Sorry, no JSON today.")));

    const brief = await generateDailyBrief(user.id, { mode: "standard", includeNarration: true }, FIXED_NOW);

    expect(brief.narration).toEqual({ text: brief.narrative, source: "local", model: null });
    expect(brief.notes).toHaveLength(1);
    expect(brief.notes[0]).toContain("Sarvam narration failed");
    expect(brief.notes[0]).toContain("Showing the local narration instead.");
    expect(brief.narrative).toContain('Your highest value next task is "Pay electricity bill"');

    const analyses = await prisma.aIAnalysis.findMany({ where: { kind: "brief_narration" } });
    expect(analyses).toHaveLength(1);
    expect(analyses[0].status).toBe("error");
    expect(analyses[0].model).toBe("sarvam-105b");
    expect(analyses[0].inputHash).toBe("2026-01-10");
    expect(analyses[0].error).toContain("not valid JSON");
  });

  it("previews the local first action for a task", () => {
    const action = firstActionPreview({ title: "Pay electricity bill", category: "finance_bills", estimatedMinutes: 10 });
    expect(action.length).toBeGreaterThan(0);
    expect(action.toLowerCase()).toContain("bill");
  });
});

describe("Ledger and insights", () => {
  let user: CurrentUser;
  beforeEach(async () => {
    user = await ensureDefaultUser();
    process.env.SARVAM_API_KEY = "";
  });

  async function seedCoreDataset() {
    const bill = await createTask(
      user.id,
      {
        title: "Pay electricity bill",
        description: "Settle the pending bill.",
        category: "finance_bills",
        deadline: "2026-01-12",
        estimatedMinutes: 20,
        energyRequired: "high",
        valuation: {
          confirmedPenaltyMinor: 20_000,
          potentialLossMinor: 100_000,
          lossProbability: 0.5,
          dailyDelayCostMinor: 1_000,
          mentalLoad: 40
        }
      },
      { now: FIXED_NOW }
    );
    const cleanRoom = await createTask(
      user.id,
      {
        title: "Clean room",
        category: "home",
        estimatedMinutes: 15,
        valuation: { confirmedBenefitMinor: 10_000, mentalLoad: 20 }
      },
      { now: FIXED_NOW }
    );
    const assignment = await createTask(
      user.id,
      {
        title: "Submit assignment",
        category: "study_learning",
        estimatedMinutes: 60,
        valuation: { confirmedBenefitMinor: 20_000, potentialBenefitMinor: 50_000, successProbability: 0.5, mentalLoad: 50 }
      },
      { now: FIXED_NOW }
    );
    await recordOutcome(user.id, assignment.id, { outcome: "completed", actualMinutes: 90 }, FIXED_NOW);
    const oldHobby = await createTask(user.id, { title: "Old hobby project", category: "other", estimatedMinutes: 120 }, { now: FIXED_NOW });
    await recordOutcome(user.id, oldHobby.id, { outcome: "abandoned", actualMinutes: 45, reason: "No longer interested" }, FIXED_NOW);
    return { bill, cleanRoom, assignment, oldHobby };
  }

  it("aggregates exposure, Later Tax, time, energy, opportunity and verified actuals in the ledger", async () => {
    const { bill, cleanRoom } = await seedCoreDataset();
    const ledger = await getLedger(user.id, FIXED_NOW, { actualsSinceDays: 30 });

    expect(ledger.generatedAt).toBe(FIXED_NOW.toISOString());
    expect(ledger.horizonDays).toBe(7);
    expect(ledger.currency).toBe("INR");
    expect(ledger.lines.map((l) => l.taskId).sort()).toEqual([bill.id, cleanRoom.id].sort());

    const billLine = ledger.lines.find((l) => l.taskId === bill.id)!;
    expect(billLine).toMatchObject({
      title: "Pay electricity bill",
      category: "finance_bills",
      status: "open",
      economicState: "at_risk",
      overdue: false,
      currency: "INR",
      confirmedRiskMinor: 0,
      probabilityWeightedRiskMinor: 50_000,
      accruedDelayCostMinor: 0,
      expectedRiskMinor: 50_000,
      expectedUpsideMinor: 0,
      expectedNetValueMinor: 0,
      expectedTotalValueMinor: -50_000,
      laterTaxMinor: 27_000,
      penaltyCrossingMinor: 20_000,
      extraRiskMinor: 27_000,
      upsideLostMinor: 0,
      extraEffortMinutes: 0,
      abandonVsNowMinor: -20_000,
      deterioratingOpportunity: false,
      estimatedMinutes: 20,
      totalEffortMinutes: 20,
      mentalLoad: 40,
      energyRequired: "high"
    });

    const cleanLine = ledger.lines.find((l) => l.taskId === cleanRoom.id)!;
    expect(cleanLine).toMatchObject({
      economicState: "liability",
      expectedRiskMinor: 0,
      expectedUpsideMinor: 10_000,
      expectedNetValueMinor: 10_000,
      expectedTotalValueMinor: 10_000,
      laterTaxMinor: 0,
      estimatedMinutes: 15,
      mentalLoad: 20,
      energyRequired: null
    });

    expect(ledger.exposure).toMatchObject({
      confirmedRiskMinor: 0,
      probabilityWeightedRiskMinor: 50_000,
      accruedDelayCostMinor: 0,
      totalExpectedRiskMinor: 50_000
    });
    expect(ledger.exposure.note).toContain("Confirmed penalties are counted only once their deadline has passed");

    expect(ledger.laterTax).toMatchObject({
      horizonDays: 7,
      totalMinor: 27_000,
      perDayMinor: Math.round(27_000 / 7),
      extraRiskMinor: 27_000,
      penaltyCrossingMinor: 20_000,
      upsideLostMinor: 0,
      extraCostMoneyMinor: 0,
      extraEffortMinutes: 0,
      extraOverheadMinutes: 0,
      tasksAffected: 1
    });
    expect(ledger.laterTax.note).toContain("It is a projection, not a booked loss.");

    expect(ledger.opportunity).toMatchObject({
      expectedUpsideAtRiskMinor: 10_000,
      deterioratingOpportunityMinor: 0,
      deterioratingOpportunityCount: 0,
      deterioratingTaskIds: []
    });
    expect(ledger.time).toEqual({
      openEstimatedMinutes: 35,
      openTotalEffortMinutes: 35,
      overheadAtRiskMinutes: 0,
      extraEffortNext7dMinutes: 0,
      overdueTaskCount: 0,
      openTaskCount: 2
    });
    expect(ledger.energy).toEqual({ openMentalLoad: 60, atRiskMentalLoad: 40, highEnergyOpenCount: 1, openTaskCount: 2 });
    expect(ledger.counts).toEqual({ open: 2, atRisk: 1, liability: 1, inProgress: 0, overdue: 0 });

    expect(ledger.actuals).toEqual({
      moneyMinor: 20_000,
      timeSavedMinutes: 0,
      opportunitiesUnlocked: 0,
      reusableAssets: 0,
      mentalLoadReduced: 50,
      completionCount: 1,
      partialCount: 0,
      sinceDays: 30
    });

    const money = ledger.dimensions.find((d) => d.key === "money")!;
    expect(money).toMatchObject({ value: 50_000, moneyMinor: 50_000, unit: "currency" });
    const time = ledger.dimensions.find((d) => d.key === "time")!;
    expect(time).toMatchObject({ value: 35, timeMinutes: 35, unit: "minutes" });
    const opportunity = ledger.dimensions.find((d) => d.key === "opportunity")!;
    expect(opportunity).toMatchObject({ value: 10_000, moneyMinor: 10_000, opportunityCount: 1 });
    const energy = ledger.dimensions.find((d) => d.key === "energy")!;
    expect(energy).toMatchObject({ value: 60, energy: 60, unit: "mental_load" });
  });

  it("reports completed vs expected calibration, estimate accuracy, weekly trends, and reality-check flags in insights", async () => {
    await seedCoreDataset();
    const insights = await getInsights(user.id, FIXED_NOW);

    expect(insights.generatedAt).toBe(FIXED_NOW.toISOString());
    expect(insights.currency).toBe("INR");

    expect(insights.laterTax).toMatchObject({
      horizonDays: 7,
      totalMinor: 27_000,
      totalFormatted: formatMoney(27_000, "INR"),
      perDayMinor: Math.round(27_000 / 7),
      upsideLostMinor: 0,
      penaltyCrossingMinor: 20_000,
      extraEffortMinutes: 0,
      tasksAffected: 1
    });
    expect(insights.currentExposure).toMatchObject({
      confirmedRiskMinor: 0,
      probabilityWeightedRiskMinor: 50_000,
      totalExpectedRiskMinor: 50_000,
      totalFormatted: formatMoney(50_000, "INR")
    });

    expect(insights.completionDividend).toMatchObject({
      periodDays: 30,
      moneyMinor: 20_000,
      moneyFormatted: formatMoney(20_000, "INR"),
      timeSavedMinutes: 0,
      opportunitiesUnlocked: 0,
      reusableAssets: 0,
      mentalLoadReduced: 50,
      completionCount: 1,
      partialCount: 0
    });

    expect(insights.estimateAccuracy).toMatchObject({
      sampleCount: 1,
      averageEstimatedMinutes: 60,
      averageActualMinutes: 90,
      meanSignedErrorMinutes: 30,
      meanAbsoluteErrorMinutes: 30,
      ratio: 1.5,
      byCategory: [{ category: "study_learning", sampleCount: 1, averageEstimatedMinutes: 60, averageActualMinutes: 90, ratio: 1.5 }]
    });
    expect(insights.estimateAccuracy.note).toContain("Completed tasks took on average 30 more minutes than estimated (actual ÷ estimate = 1.50).");

    expect(insights.outcomeCalibration).toMatchObject({
      completedCount: 1,
      partialCount: 0,
      abandonedCount: 1,
      expectedUpsideMinor: 45_000,
      verifiedValueMinor: 20_000,
      expectedRiskMinor: 0,
      confirmedPenaltyMinor: 0,
      calibrationRatio: 0.44
    });
    expect(insights.outcomeCalibration.note).toContain("Recorded verified value is 44% of the expected upside");

    expect(insights.completionTrends.weeks).toHaveLength(8);
    expect(insights.completionTrends.weeks[7]).toEqual({
      weekStart: "2026-01-05",
      completed: 1,
      partial: 0,
      abandoned: 1,
      verifiedValueMinor: 20_000
    });
    expect(insights.completionTrends.weeks.slice(0, 7).every((w) => w.completed === 0 && w.partial === 0 && w.abandoned === 0 && w.verifiedValueMinor === 0)).toBe(true);
    expect(insights.completionTrends).toMatchObject({ totalCompleted: 1, totalPartial: 0, totalAbandoned: 1 });

    expect(insights.frequentlyPostponed).toEqual([]);
    expect(insights.commonBlockers).toEqual([]);
    expect(insights.delayedPatterns.byCategory).toEqual([
      {
        category: "finance_bills",
        openCount: 1,
        atRiskCount: 1,
        laterTaxMinor: 27_000,
        expectedRiskMinor: 50_000,
        postponeTotal: 0
      },
      { category: "home", openCount: 1, atRiskCount: 0, laterTaxMinor: 0, expectedRiskMinor: 0, postponeTotal: 0 }
    ]);
    expect(insights.leverage).toMatchObject({ tasks: [], totalOpenDependents: 0 });
    expect(insights.leverage.note).toContain("No open task currently unlocks another open task.");

    expect(insights.tenMinuteActions).toHaveLength(2);
    expect(insights.tenMinuteActions[0]).toMatchObject({ title: "Pay electricity bill" });
    expect(insights.tenMinuteActions[0].minutes).toBe(insights.tenMinuteActions[0].steps.reduce((sum, s) => sum + s.minutes, 0));
    expect(insights.tenMinuteActions[0].steps.length).toBeGreaterThan(0);

    expect(insights.realityCheck).toMatchObject({ abandonedWithEffortCount: 1, writtenOffEffortMinutes: 45 });
    expect(insights.realityCheck.flags).toEqual([
      "1 written-off task(s) consumed 45 minutes first. That time is spent; the only decision now is whether continuing is worth the remaining effort."
    ]);

    expect(insights.writeOffCandidates).toEqual([]);
    expect(insights.antiDrift).toEqual([]);
    expect(insights.notes).toEqual([]);

    // Anti-drift flags tasks untouched for 14+ days when the report is generated later.
    const later = await getInsights(user.id, daysAfter(FIXED_NOW, 20));
    expect(later.antiDrift).toHaveLength(2);
    expect(later.antiDrift[0]).toMatchObject({ daysSinceActivity: 20 });
    expect(later.antiDrift[0].note).toBe("Untouched for 20 days. If it still matters, give it a 10-minute next action; if not, write it off.");
  });

  it("surfaces frequent postponers, grouped blockers, leverage, write-off candidates, and excludes blocked tasks from 10-minute actions", async () => {
    const bill = await createTask(
      user.id,
      { title: "Pay bill", blockers: ["Need bill copy"] },
      { now: FIXED_NOW }
    );
    const internet = await createTask(
      user.id,
      { title: "Pay internet", blockers: ["need bill copy"] },
      { now: FIXED_NOW }
    );
    await recordOutcome(user.id, internet.id, { outcome: "blocked", blocker: "need bill copy" }, FIXED_NOW);

    const oldBook = await createTask(
      user.id,
      { title: "Read old book", estimatedMinutes: 120, valuation: { completionCostMoneyMinor: 100_000 } },
      { now: FIXED_NOW }
    );
    await recordOutcome(user.id, oldBook.id, { outcome: "rescheduled", postponeDays: 3, reason: "Not today" }, FIXED_NOW);
    await recordOutcome(user.id, oldBook.id, { outcome: "rescheduled", postponeDays: 3, reason: "Still not today" }, FIXED_NOW);

    const magazine = await createTask(
      user.id,
      { title: "Read old magazine", estimatedMinutes: 60, valuation: { confirmedBenefitMinor: 10_000, completionCostMoneyMinor: 100_000 } },
      { now: FIXED_NOW }
    );

    const form = await createTask(
      user.id,
      { title: "Get form signed", valuation: { potentialBenefitMinor: 100_000, successProbability: 0.5 } },
      { now: FIXED_NOW }
    );
    const submit = await createTask(
      user.id,
      { title: "Submit form", dependencyIds: [form.id], valuation: { confirmedBenefitMinor: 20_000 } },
      { now: FIXED_NOW }
    );

    const insights = await getInsights(user.id, FIXED_NOW);

    expect(insights.frequentlyPostponed).toEqual([
      {
        taskId: oldBook.id,
        title: "Read old book",
        postponeCount: 2,
        lastPostponedAt: FIXED_NOW,
        deadline: new Date("2026-01-16T09:00:00.000Z"),
        laterTaxMinor: 0,
        status: "open"
      }
    ]);

    expect(insights.commonBlockers).toHaveLength(1);
    expect(insights.commonBlockers[0]).toMatchObject({ blocker: "need bill copy", count: 2 });
    expect(insights.commonBlockers[0].taskIds.sort()).toEqual([bill.id, internet.id].sort());
    expect(insights.commonBlockers[0].titles.sort()).toEqual(["Pay bill", "Pay internet"]);

    expect(insights.leverage.totalOpenDependents).toBe(1);
    expect(insights.leverage.tasks).toHaveLength(1);
    expect(insights.leverage.tasks[0]).toMatchObject({
      taskId: form.id,
      title: "Get form signed",
      dependentsCount: 1,
      dependentsUnlockValueMinor: 20_000,
      dependentsUnlockValueFormatted: formatMoney(20_000, "INR"),
      openDependents: ["Submit form"]
    });
    expect(insights.leverage.note).toContain("Completing these tasks unblocks other open tasks.");

    // Both the postponed book and the negative-value magazine are write-off candidates, best first.
    expect(insights.writeOffCandidates).toHaveLength(2);
    expect(insights.writeOffCandidates[0]).toMatchObject({
      taskId: oldBook.id,
      title: "Read old book",
      abandonVsNowMinor: 100_000,
      abandonVsNowFormatted: formatMoney(100_000, "INR"),
      expectedNetValueMinor: -100_000,
      expectedNetValueFormatted: formatMoney(-100_000, "INR"),
      postponeCount: 2,
      recommendation: "schedule"
    });
    expect(insights.writeOffCandidates[0].why).toBe(
      `Abandoning is estimated to leave you ${formatMoney(100_000, "INR")} better off than completing now, after accounting for remaining effort and exposure.`
    );
    expect(insights.writeOffCandidates[1]).toMatchObject({
      taskId: magazine.id,
      title: "Read old magazine",
      abandonVsNowMinor: 90_000,
      abandonVsNowFormatted: formatMoney(90_000, "INR"),
      expectedNetValueMinor: -90_000,
      expectedNetValueFormatted: formatMoney(-90_000, "INR"),
      postponeCount: 0,
      recommendation: "schedule"
    });
    expect(insights.writeOffCandidates[1].why).toBe(
      `Abandoning is estimated to leave you ${formatMoney(90_000, "INR")} better off than completing now, after accounting for remaining effort and exposure.`
    );

    // Blocked tasks (internet) are excluded from ten-minute actions.
    expect(insights.tenMinuteActions.length).toBeGreaterThan(0);
    expect(insights.tenMinuteActions.map((a) => a.taskId)).not.toContain(internet.id);

    // Postponed task shows up in its category's postpone total.
    const other = insights.delayedPatterns.byCategory.find((c) => c.category === "other")!;
    expect(other.postponeTotal).toBe(2);
    expect(other.openCount).toBeGreaterThanOrEqual(2);
    expect(submit.id).toBeTruthy();
  });

  it("flags when many open tasks have no delay-cost assumptions at all", async () => {
    for (const title of ["Task one", "Task two", "Task three", "Task four"]) {
      await createTask(user.id, { title }, { now: FIXED_NOW });
    }
    const ledger = await getLedger(user.id, FIXED_NOW);
    expect(ledger.laterTax.totalMinor).toBe(0);
    expect(ledger.counts.open).toBe(4);

    const insights = await getInsights(user.id, FIXED_NOW);
    expect(insights.realityCheck.flags).toEqual([
      "Most open tasks have no delay cost or decay entered. If waiting really is free, that is fine; if not, add the real consequence so priority reflects it."
    ]);
    expect(insights.writeOffCandidates).toEqual([]);
    expect(insights.tenMinuteActions).toHaveLength(3);
  });

  it("flags a consistent estimate buffer and handles partially completed records in accuracy and calibration", async () => {
    for (const title of ["Essay one", "Essay two", "Essay three"]) {
      const task = await createTask(
        user.id,
        { title, category: "study_learning", estimatedMinutes: 30, valuation: { confirmedBenefitMinor: 0 } },
        { now: FIXED_NOW }
      );
      await recordOutcome(user.id, task.id, { outcome: "completed", actualMinutes: 60 }, FIXED_NOW);
    }
    const partial = await createTask(
      user.id,
      { title: "Essay four", category: "study_learning", estimatedMinutes: 30 },
      { now: FIXED_NOW }
    );
    await recordOutcome(user.id, partial.id, { outcome: "partially_completed", actualMinutes: 60, verifiedValueMinor: 5_000 }, FIXED_NOW);

    const insights = await getInsights(user.id, FIXED_NOW);

    expect(insights.estimateAccuracy).toMatchObject({
      sampleCount: 4,
      averageEstimatedMinutes: 30,
      averageActualMinutes: 60,
      meanSignedErrorMinutes: 30,
      meanAbsoluteErrorMinutes: 30,
      ratio: 2,
      byCategory: [{ category: "study_learning", sampleCount: 4, averageEstimatedMinutes: 30, averageActualMinutes: 60, ratio: 2 }]
    });
    expect(insights.estimateAccuracy.note).toContain("Completed tasks took on average 30 more minutes than estimated (actual ÷ estimate = 2.00).");

    expect(insights.outcomeCalibration).toMatchObject({
      completedCount: 3,
      partialCount: 1,
      abandonedCount: 0,
      expectedUpsideMinor: 0,
      verifiedValueMinor: 5_000,
      expectedRiskMinor: 0,
      confirmedPenaltyMinor: 0,
      calibrationRatio: null
    });
    expect(insights.outcomeCalibration.note).toBe("Completed tasks had no expected upside snapshot to compare against.");

    expect(insights.completionDividend).toMatchObject({
      moneyMinor: 5_000,
      completionCount: 3,
      partialCount: 1
    });
    expect(insights.completionTrends).toMatchObject({ totalCompleted: 3, totalPartial: 1, totalAbandoned: 0 });

    expect(insights.realityCheck.flags).toEqual([
      "Your actual effort averages 2.0× your estimate. Add a buffer before promising deadlines."
    ]);
  });
});
