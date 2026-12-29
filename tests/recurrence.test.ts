import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { ensureDefaultUser, type CurrentUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import {
  advanceRun,
  computeInitialRun,
  createRecurrence,
  deleteRecurrence,
  getRecurrence,
  listRecurrences,
  occurrenceDeadline,
  occurrenceKeyFor,
  processDueRecurrences,
  updateRecurrence
} from "@/lib/recurrences/service";
import { FIXED_NOW } from "./helpers";

async function expectAppError(promise: Promise<unknown>, code: string, status: number): Promise<AppError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe(code);
    expect((error as AppError).status).toBe(status);
    return error as AppError;
  }
  throw new Error(`Expected AppError ${code} but the call resolved`);
}

describe("Recurrence date rules", () => {
  it("computes initial runs for daily, weekly, monthly and yearly rules", () => {
    // FIXED_NOW is Saturday 2026-01-10T09:00:00Z.
    expect(computeInitialRun(FIXED_NOW, { frequency: "daily", interval: 1, dayOfWeek: null, dayOfMonth: null }).toISOString()).toBe(
      FIXED_NOW.toISOString()
    );
    // Next Monday (day 1) on or after Saturday is 12 January.
    expect(computeInitialRun(FIXED_NOW, { frequency: "weekly", interval: 1, dayOfWeek: 1, dayOfMonth: null }).toISOString()).toBe(
      "2026-01-12T09:00:00.000Z"
    );
    // Same weekday returns the same instant.
    expect(computeInitialRun(FIXED_NOW, { frequency: "weekly", interval: 1, dayOfWeek: 6, dayOfMonth: null }).toISOString()).toBe(
      FIXED_NOW.toISOString()
    );
    // Weekly without a weekday keeps the start date.
    expect(computeInitialRun(FIXED_NOW, { frequency: "weekly", interval: 2, dayOfWeek: null, dayOfMonth: null }).toISOString()).toBe(
      FIXED_NOW.toISOString()
    );
    // Monthly sets the requested day within the start month.
    expect(computeInitialRun(FIXED_NOW, { frequency: "monthly", interval: 1, dayOfWeek: null, dayOfMonth: 5 }).toISOString()).toBe(
      "2026-01-05T09:00:00.000Z"
    );
    // Monthly day beyond the month length clamps to the last day.
    const jan31 = new Date("2026-01-31T09:00:00.000Z");
    expect(computeInitialRun(jan31, { frequency: "monthly", interval: 1, dayOfWeek: null, dayOfMonth: 31 }).toISOString()).toBe(
      jan31.toISOString()
    );
    const feb28 = new Date("2026-02-28T09:00:00.000Z");
    const clampedStart = new Date("2026-02-01T09:00:00.000Z");
    expect(computeInitialRun(clampedStart, { frequency: "monthly", interval: 1, dayOfWeek: null, dayOfMonth: 31 }).toISOString()).toBe(
      feb28.toISOString()
    );
    // Yearly uses the same day-of-month alignment.
    expect(
      computeInitialRun(new Date("2026-03-15T09:00:00.000Z"), { frequency: "yearly", interval: 1, dayOfWeek: null, dayOfMonth: 20 }).toISOString()
    ).toBe("2026-03-20T09:00:00.000Z");
    expect(computeInitialRun(FIXED_NOW, { frequency: "yearly", interval: 1, dayOfWeek: null, dayOfMonth: null }).toISOString()).toBe(
      FIXED_NOW.toISOString()
    );
  });

  it("advances runs according to frequency, interval, weekday and clamping", () => {
    const jan12 = new Date("2026-01-12T09:00:00.000Z"); // Monday
    expect(advanceRun(jan12, { frequency: "daily", interval: 3, dayOfWeek: null, dayOfMonth: null }).toISOString()).toBe(
      "2026-01-15T09:00:00.000Z"
    );
    expect(advanceRun(jan12, { frequency: "weekly", interval: 1, dayOfWeek: 1, dayOfMonth: null }).toISOString()).toBe(
      "2026-01-19T09:00:00.000Z"
    );
    // Two-week interval then align to Wednesday.
    expect(advanceRun(jan12, { frequency: "weekly", interval: 2, dayOfWeek: 3, dayOfMonth: null }).toISOString()).toBe(
      "2026-01-28T09:00:00.000Z"
    );
    expect(advanceRun(jan12, { frequency: "weekly", interval: 2, dayOfWeek: null, dayOfMonth: null }).toISOString()).toBe(
      "2026-01-26T09:00:00.000Z"
    );
    // Monthly clamping: Jan 31 -> Feb 28 -> Mar 31 with dayOfMonth 31.
    const jan31 = new Date("2026-01-31T09:00:00.000Z");
    const feb = advanceRun(jan31, { frequency: "monthly", interval: 1, dayOfWeek: null, dayOfMonth: 31 });
    expect(feb.toISOString()).toBe("2026-02-28T09:00:00.000Z");
    const mar = advanceRun(feb, { frequency: "monthly", interval: 1, dayOfWeek: null, dayOfMonth: 31 });
    expect(mar.toISOString()).toBe("2026-03-31T09:00:00.000Z");
    // Without dayOfMonth the day is clamped from the current date (Jan 31 -> Feb 28).
    expect(advanceRun(jan31, { frequency: "monthly", interval: 1, dayOfWeek: null, dayOfMonth: null }).toISOString()).toBe(
      "2026-02-28T09:00:00.000Z"
    );
    // Yearly keeps 29 Feb where possible and clamps otherwise.
    const leap = new Date("2028-02-29T09:00:00.000Z");
    expect(advanceRun(leap, { frequency: "yearly", interval: 1, dayOfWeek: null, dayOfMonth: 29 }).toISOString()).toBe(
      "2029-02-28T09:00:00.000Z"
    );
    expect(advanceRun(leap, { frequency: "yearly", interval: 4, dayOfWeek: null, dayOfMonth: null }).toISOString()).toBe(
      "2032-02-29T09:00:00.000Z"
    );
  });

  it("builds occurrence deadlines and keys", () => {
    const runAt = new Date("2026-01-25T09:00:00.000Z");
    expect(occurrenceDeadline(runAt, 3)).toBe("2026-01-28T09:00:00.000Z");
    expect(occurrenceDeadline(runAt, 0)).toBe("2026-01-25T09:00:00.000Z");
    expect(occurrenceDeadline(runAt, -5)).toBe("2026-01-25T09:00:00.000Z");
    expect(occurrenceKeyFor("rec-1", runAt)).toBe("rec-1:2026-01-25T09:00:00.000Z");
  });
});

describe("Recurrence CRUD", () => {
  let user: CurrentUser;
  beforeEach(async () => {
    user = await ensureDefaultUser();
  });

  const now = new Date("2026-01-20T09:00:00.000Z");

  it("creates a recurrence and its first task with valuation template, deadline offset and occurrence key", async () => {
    const result = await createRecurrence(
      user.id,
      {
        title: "Pay credit card bill",
        description: "Monthly card payment",
        category: "finance_bills",
        frequency: "monthly",
        interval: 1,
        dayOfMonth: 25,
        startAt: "2026-01-20",
        estimatedMinutes: 10,
        deadlineOffsetDays: 1,
        valuationTemplate: { confirmedPenaltyMinor: 50_000, assumptions: ["Rs 500 late fee"] },
        generateNow: true
      },
      now
    );

    expect(result.createdFirst).toBe(true);
    expect(result.initialTaskId).toBeTruthy();
    const rec = result.recurrence;
    expect(rec).toMatchObject({
      title: "Pay credit card bill",
      description: "Monthly card payment",
      category: "finance_bills",
      frequency: "monthly",
      interval: 1,
      dayOfMonth: 25,
      dayOfWeek: null,
      active: true,
      estimatedMinutes: 10,
      deadlineOffsetDays: 1
    });
    // First run is 25 Jan 2026 09:00 UTC, next run 25 Feb 2026 09:00 UTC.
    expect(rec.nextRunAt.toISOString()).toBe("2026-02-25T09:00:00.000Z");
    expect(rec.lastRunAt?.toISOString()).toBe(now.toISOString());
    expect(JSON.parse(rec.valuationTemplate ?? "{}")).toEqual({ confirmedPenaltyMinor: 50_000, assumptions: ["Rs 500 late fee"] });

    const task = await prisma.task.findUniqueOrThrow({
      where: { id: result.initialTaskId! },
      include: { valuations: true, events: true }
    });
    expect(task).toMatchObject({
      title: "Pay credit card bill",
      description: "Monthly card payment",
      category: "finance_bills",
      source: "recurrence",
      status: "open",
      estimatedMinutes: 10,
      recurrenceId: rec.id,
      occurrenceKey: `${rec.id}:2026-01-25T09:00:00.000Z`
    });
    expect(task.deadline?.toISOString()).toBe("2026-01-26T09:00:00.000Z");
    expect(task.valuations).toHaveLength(1);
    expect(task.valuations[0].confirmedPenaltyMinor).toBe(50_000);
    expect(JSON.parse(task.valuations[0].assumptions ?? "[]")).toEqual(["Rs 500 late fee"]);
    expect(task.events.find((e) => e.type === "created")!.message).toBe("Task created from recurrence capture");
    // Expected state: future deadline with confirmed penalty is at risk.
    expect(task.economicState).toBe("at_risk");

    const listed = await listRecurrences(user.id);
    expect(listed).toHaveLength(1);
    expect(listed[0]._count.tasks).toBe(1);
  });

  it("creates a recurrence without generating the first task when generateNow is false", async () => {
    const result = await createRecurrence(
      user.id,
      {
        title: "Weekly review",
        frequency: "weekly",
        interval: 1,
        dayOfWeek: 1,
        deadlineOffsetDays: 0,
        generateNow: false
      },
      FIXED_NOW
    );

    expect(result.initialTaskId).toBeNull();
    expect(result.createdFirst).toBe(false);
    expect(result.recurrence.category).toBe("other");
    expect(result.recurrence.description).toBe("");
    expect(result.recurrence.deadlineOffsetDays).toBe(0);
    expect(result.recurrence.valuationTemplate).toBeNull();
    expect(result.recurrence.lastRunAt).toBeNull();
    // Next Monday after Saturday 10 Jan 2026 is 12 Jan 2026 09:00 UTC.
    expect(result.recurrence.nextRunAt.toISOString()).toBe("2026-01-12T09:00:00.000Z");
    expect(await prisma.task.count({ where: { recurrenceId: result.recurrence.id } })).toBe(0);
  });

  it("updates fields, recomputes nextRunAt when the rule changes, and validates nextRunAt", async () => {
    const { recurrence } = await createRecurrence(
      user.id,
      {
        title: "Weekly review",
        frequency: "weekly",
        interval: 1,
        dayOfWeek: 1,
        startAt: "2099-01-15T09:00:00.000Z",
        deadlineOffsetDays: 0,
        generateNow: false
      },
      FIXED_NOW
    );
    expect(recurrence.nextRunAt.toISOString()).toBe("2099-01-19T09:00:00.000Z"); // Monday after Thu 15 Jan 2099

    const explicit = await updateRecurrence(user.id, recurrence.id, {
      title: "Updated review",
      estimatedMinutes: 20,
      deadlineOffsetDays: 2,
      active: false,
      nextRunAt: "2099-02-01T09:00:00.000Z",
      valuationTemplate: { confirmedBenefitMinor: 1_000 }
    });
    expect(explicit).toMatchObject({
      title: "Updated review",
      estimatedMinutes: 20,
      deadlineOffsetDays: 2,
      active: false
    });
    expect(explicit.nextRunAt.toISOString()).toBe("2099-02-01T09:00:00.000Z");
    expect(JSON.parse(explicit.valuationTemplate ?? "{}")).toEqual({ confirmedBenefitMinor: 1_000 });

    // Changing the rule recomputes nextRunAt from the future nextRunAt.
    const rescheduled = await updateRecurrence(user.id, recurrence.id, { frequency: "monthly", dayOfMonth: 5 });
    expect(rescheduled.nextRunAt.toISOString()).toBe("2099-02-05T09:00:00.000Z");
    expect(rescheduled.dayOfWeek).toBe(1);

    await updateRecurrence(user.id, recurrence.id, { nextRunAt: "2099-03-01T00:00:00.000Z" });
    await expectAppError(updateRecurrence(user.id, recurrence.id, { nextRunAt: "not-a-date" }), "BAD_REQUEST", 400);
    await expectAppError(updateRecurrence(user.id, "missing-recurrence", { title: "x" }), "NOT_FOUND", 404);
  });

  it("deletes a recurrence but keeps already generated tasks", async () => {
    const { recurrence, initialTaskId } = await createRecurrence(
      user.id,
      {
        title: "Daily standup",
        frequency: "daily",
        interval: 1,
        deadlineOffsetDays: 0,
        generateNow: true
      },
      FIXED_NOW
    );

    await deleteRecurrence(user.id, recurrence.id);
    await expectAppError(getRecurrence(user.id, recurrence.id), "NOT_FOUND", 404);
    const task = await prisma.task.findUniqueOrThrow({ where: { id: initialTaskId! } });
    expect(task.recurrenceId).toBeNull();
    expect(task.occurrenceKey).toBeTruthy();
    await expectAppError(deleteRecurrence(user.id, recurrence.id), "NOT_FOUND", 404);
  });
});

describe("Processing due recurrences", () => {
  let user: CurrentUser;
  beforeEach(async () => {
    user = await ensureDefaultUser();
  });

  it("does nothing when no recurrence is due", async () => {
    await createRecurrence(
      user.id,
      { title: "Weekly review", frequency: "weekly", interval: 1, dayOfWeek: 1, deadlineOffsetDays: 0, generateNow: false },
      FIXED_NOW
    );
    const result = await processDueRecurrences(user.id, FIXED_NOW);
    expect(result).toEqual({ processed: 0, tasksCreated: [], recurrences: [] });
    expect(await prisma.task.count()).toBe(0);
  });

  it("catches up every missed occurrence, advances nextRunAt, and is idempotent via occurrence keys", async () => {
    const { recurrence } = await createRecurrence(
      user.id,
      {
        title: "Weekly review",
        frequency: "weekly",
        interval: 1,
        dayOfWeek: 1,
        estimatedMinutes: 15,
        deadlineOffsetDays: 0,
        generateNow: false
      },
      FIXED_NOW
    );
    expect(recurrence.nextRunAt.toISOString()).toBe("2026-01-12T09:00:00.000Z");

    const now = new Date("2026-01-26T10:00:00.000Z"); // Monday, after the 09:00 run
    const result = await processDueRecurrences(user.id, now);
    expect(result.processed).toBe(1);
    expect(result.tasksCreated.map((t) => t.runAt)).toEqual([
      "2026-01-12T09:00:00.000Z",
      "2026-01-19T09:00:00.000Z",
      "2026-01-26T09:00:00.000Z"
    ]);
    expect(result.tasksCreated.every((t) => t.recurrenceId === recurrence.id)).toBe(true);
    expect(result.recurrences).toEqual([
      { id: recurrence.id, nextRunAt: new Date("2026-02-02T09:00:00.000Z"), generated: 3 }
    ]);

    const tasks = await prisma.task.findMany({ orderBy: { deadline: "asc" } });
    expect(tasks).toHaveLength(3);
    expect(tasks.every((t) => t.source === "recurrence" && t.recurrenceId === recurrence.id && t.estimatedMinutes === 15)).toBe(true);
    expect(tasks.map((t) => t.occurrenceKey)).toEqual([
      `${recurrence.id}:2026-01-12T09:00:00.000Z`,
      `${recurrence.id}:2026-01-19T09:00:00.000Z`,
      `${recurrence.id}:2026-01-26T09:00:00.000Z`
    ]);
    expect(tasks.map((t) => t.deadline?.toISOString())).toEqual([
      "2026-01-12T09:00:00.000Z",
      "2026-01-19T09:00:00.000Z",
      "2026-01-26T09:00:00.000Z"
    ]);

    const stored = await getRecurrence(user.id, recurrence.id);
    expect(stored.nextRunAt.toISOString()).toBe("2026-02-02T09:00:00.000Z");
    expect(stored.lastRunAt?.toISOString()).toBe(now.toISOString());

    // A second pass at the same time has nothing due.
    const secondPass = await processDueRecurrences(user.id, now);
    expect(secondPass).toEqual({ processed: 0, tasksCreated: [], recurrences: [] });

    // Even if the pointer is rewound, existing occurrence keys prevent duplicates.
    await prisma.recurrence.update({ where: { id: recurrence.id }, data: { nextRunAt: new Date("2026-01-12T09:00:00.000Z") } });
    const rewound = await processDueRecurrences(user.id, now);
    expect(rewound.processed).toBe(1);
    expect(rewound.tasksCreated).toEqual([]);
    expect(rewound.recurrences[0].generated).toBe(0);
    expect(rewound.recurrences[0].nextRunAt.toISOString()).toBe("2026-02-02T09:00:00.000Z");
    expect(await prisma.task.count()).toBe(3);
  });

  it("caps catch-up at 12 occurrences per run and continues on the next run", async () => {
    const { recurrence } = await createRecurrence(
      user.id,
      {
        title: "Daily habit",
        frequency: "daily",
        interval: 1,
        startAt: "2026-01-01",
        deadlineOffsetDays: 0,
        generateNow: false
      },
      FIXED_NOW
    );
    expect(recurrence.nextRunAt.toISOString()).toBe("2026-01-01T09:00:00.000Z");

    const now = new Date("2026-02-01T09:00:00.000Z");
    const first = await processDueRecurrences(user.id, now);
    expect(first.processed).toBe(1);
    expect(first.tasksCreated).toHaveLength(12);
    expect(first.recurrences[0].generated).toBe(12);
    expect(first.tasksCreated[0].runAt).toBe("2026-01-01T09:00:00.000Z");
    expect(first.tasksCreated[11].runAt).toBe("2026-01-12T09:00:00.000Z");
    expect(first.recurrences[0].nextRunAt.toISOString()).toBe("2026-01-13T09:00:00.000Z");

    const second = await processDueRecurrences(user.id, now);
    expect(second.tasksCreated).toHaveLength(12);
    expect(second.tasksCreated[0].runAt).toBe("2026-01-13T09:00:00.000Z");
    expect(second.recurrences[0].nextRunAt.toISOString()).toBe("2026-01-25T09:00:00.000Z");
    expect(await prisma.task.count()).toBe(24);
  });

  it("skips paused recurrences and processes only active due ones", async () => {
    const paused = await createRecurrence(
      user.id,
      { title: "Paused", frequency: "daily", interval: 1, startAt: "2026-01-01", deadlineOffsetDays: 0, generateNow: false },
      FIXED_NOW
    );
    await updateRecurrence(user.id, paused.recurrence.id, { active: false });
    const active = await createRecurrence(
      user.id,
      { title: "Active", frequency: "daily", interval: 1, startAt: "2026-01-09", deadlineOffsetDays: 0, generateNow: false },
      FIXED_NOW
    );

    const now = new Date("2026-01-10T10:00:00.000Z");
    const result = await processDueRecurrences(user.id, now);
    expect(result.processed).toBe(1);
    expect(result.recurrences.map((r) => r.id)).toEqual([active.recurrence.id]);
    expect(result.tasksCreated.map((t) => t.runAt)).toEqual(["2026-01-09T09:00:00.000Z", "2026-01-10T09:00:00.000Z"]);

    const pausedTasks = await prisma.task.count({ where: { recurrenceId: paused.recurrence.id } });
    expect(pausedTasks).toBe(0);
    const pausedRow = await getRecurrence(user.id, paused.recurrence.id);
    expect(pausedRow.nextRunAt.toISOString()).toBe("2026-01-01T09:00:00.000Z");
  });

  it("uses the latest valuation template and rule when generating at due time", async () => {
    const { recurrence } = await createRecurrence(
      user.id,
      { title: "Invoice follow-up", frequency: "weekly", interval: 1, dayOfWeek: 1, deadlineOffsetDays: 0, generateNow: false },
      FIXED_NOW
    );
    await updateRecurrence(user.id, recurrence.id, {
      title: "Invoice follow-up (updated)",
      estimatedMinutes: 25,
      deadlineOffsetDays: 2,
      valuationTemplate: { potentialBenefitMinor: 100_000, successProbability: 0.5 }
    });

    const result = await processDueRecurrences(user.id, new Date("2026-01-12T09:30:00.000Z"));
    expect(result.tasksCreated).toHaveLength(1);
    const task = await prisma.task.findUniqueOrThrow({
      where: { id: result.tasksCreated[0].taskId },
      include: { valuations: true }
    });
    expect(task.title).toBe("Invoice follow-up (updated)");
    expect(task.estimatedMinutes).toBe(25);
    expect(task.deadline?.toISOString()).toBe("2026-01-14T09:00:00.000Z");
    expect(task.valuations[0].potentialBenefitMinor).toBe(100_000);
    expect(task.valuations[0].successProbability).toBe(0.5);
    expect(task.valuations[0].source).toBe("user");
  });
});
