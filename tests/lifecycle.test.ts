import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { ensureDefaultUser, type CurrentUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { FIXED_NOW } from "./helpers";
import {
  abandonTask,
  addManualEvidence,
  clearPriorityOverride,
  createTask,
  deleteTask,
  getTaskDetail,
  linkEvidence,
  recordOutcome,
  reopenTask,
  setPriorityOverride,
  updateTask,
  updateValuation
} from "@/lib/tasks/service";
import { getRankedTasks } from "@/lib/priority";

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

describe("Task creation", () => {
  let user: CurrentUser;
  beforeEach(async () => {
    user = await ensureDefaultUser();
  });

  it("creates a task with a user valuation, event log, and deadline reminder", async () => {
    const detail = await createTask(
      user.id,
      {
        title: "Pay electricity bill",
        category: "finance_bills",
        deadline: "2026-01-15",
        estimatedMinutes: 15,
        blockers: ["Need bill copy"],
        valuation: {
          confirmedPenaltyMinor: 20_000,
          confidence: 0.9,
          assumptions: ["Rs 200 late fee if paid after the 15th"]
        }
      },
      { now: FIXED_NOW, source: "manual" }
    );

    expect(detail.title).toBe("Pay electricity bill");
    expect(detail.status).toBe("open");
    expect(detail.source).toBe("manual");
    expect(detail.isIllustrative).toBe(false);
    expect(detail.deadline?.toISOString()).toBe("2026-01-15T23:59:59.999Z");
    expect(detail.estimatedMinutes).toBe(15);
    expect(detail.blockersList).toEqual(["Need bill copy"]);
    expect(detail.economicState).toBe("at_risk");
    expect(detail.derived.economicState).toBe("at_risk");

    expect(detail.currentValuation).not.toBeNull();
    expect(detail.currentValuation!.version).toBe(1);
    expect(detail.currentValuation!.isCurrent).toBe(true);
    expect(detail.currentValuation!.source).toBe("user");
    expect(detail.currentValuation!.confirmedPenaltyMinor).toBe(20_000);
    expect(detail.currentValuation!.confidence).toBe(0.9);
    expect(detail.assumptionsList).toEqual(["Rs 200 late fee if paid after the 15th"]);

    const createdEvent = detail.events.find((e) => e.type === "created");
    expect(createdEvent).toBeTruthy();
    expect(createdEvent!.message).toBe("Task created from manual capture");
    expect(createdEvent!.data).toMatchObject({ source: "manual", initialEconomicState: "at_risk" });
    expect(createdEvent!.actor).toBe("user");

    const reminder = await prisma.reminder.findFirst({ where: { taskId: detail.id } });
    expect(reminder).not.toBeNull();
    expect(reminder!.type).toBe("deadline");
    expect(reminder!.status).toBe("scheduled");
    expect(reminder!.remindAt.toISOString()).toBe("2026-01-15T23:59:59.999Z");
  });

  it("marks valuations as default when the user supplied no valuation fields", async () => {
    const detail = await createTask(user.id, { title: "Think about side project" }, { now: FIXED_NOW });

    expect(detail.category).toBe("other");
    expect(detail.deadline).toBeNull();
    expect(detail.currentValuation!.source).toBe("default");
    expect(detail.currentValuation!.confidence).toBe(0.6);
    expect(detail.economicState).toBe("liability");
    const reminders = await prisma.reminder.count({ where: { taskId: detail.id } });
    expect(reminders).toBe(0);
  });

  it("records the capture source and actor on events", async () => {
    const detail = await createTask(user.id, { title: "Call the bank" }, { now: FIXED_NOW, source: "voice", actor: "system" });
    expect(detail.source).toBe("voice");
    const createdEvent = detail.events.find((e) => e.type === "created")!;
    expect(createdEvent.message).toBe("Task created from voice capture");
    expect(createdEvent.actor).toBe("system");
  });

  it("rejects an unparseable deadline and an unknown task lookup", async () => {
    await expectAppError(createTask(user.id, { title: "Bad deadline", deadline: "next friday" }, { now: FIXED_NOW }), "BAD_REQUEST", 400);
    const error = await expectAppError(getTaskDetail(user.id, "does-not-exist"), "NOT_FOUND", 404);
    expect(error.message).toBe("Task not found");
  });

  it("links dependencies and reports unresolved dependency counts", async () => {
    const first = await createTask(user.id, { title: "Download form" }, { now: FIXED_NOW });
    const second = await createTask(user.id, { title: "Fill form", dependencyIds: [first.id] }, { now: FIXED_NOW });

    expect(second.dependencies.map((d) => d.dependsOnId)).toEqual([first.id]);
    expect(second.derived.unresolvedDependencies).toBe(1);
    const refreshedFirst = await getTaskDetail(user.id, first.id, FIXED_NOW);
    expect(refreshedFirst.dependents.length).toBe(1);
    expect(refreshedFirst.derived.dependentsCount).toBe(1);
  });
});

describe("Task updates", () => {
  let user: CurrentUser;
  beforeEach(async () => {
    user = await ensureDefaultUser();
  });

  it("updates editable fields, re-derives economic state, and logs the changed fields", async () => {
    const task = await createTask(user.id, { title: "Draft report", estimatedMinutes: 30 }, { now: FIXED_NOW });
    const updated = await updateTask(
      user.id,
      task.id,
      {
        title: "Draft final report",
        deadline: "2026-01-12",
        estimatedMinutes: 45,
        blockers: ["Waiting for data"],
        missingInfo: ["Q4 numbers"],
        potentialOutcomes: ["Report submitted"],
        dependenciesNote: ["Needs review from manager"]
      },
      FIXED_NOW
    );

    expect(updated.title).toBe("Draft final report");
    expect(updated.deadline?.toISOString()).toBe("2026-01-12T23:59:59.999Z");
    expect(updated.estimatedMinutes).toBe(45);
    // The current valuation record tracks the estimate changes.
    expect(updated.currentValuation!.estimatedMinutes).toBe(45);
    expect(updated.blockersList).toEqual(["Waiting for data"]);
    expect(updated.missingInfoList).toEqual(["Q4 numbers"]);
    expect(updated.potentialOutcomesList).toEqual(["Report submitted"]);
    expect(updated.dependenciesNoteList).toEqual(["Needs review from manager"]);

    const event = updated.events.find((e) => e.type === "updated")!;
    expect(event.data).toMatchObject({
      changed: expect.arrayContaining(["title", "deadline", "estimatedMinutes", "blockers", "missingInfo", "potentialOutcomes", "dependenciesNote"])
    });
    expect(event.message).toContain("title");
  });

  it("filters self-dependencies and unknown ids when replacing dependencies", async () => {
    const a = await createTask(user.id, { title: "A" }, { now: FIXED_NOW });
    const b = await createTask(user.id, { title: "B" }, { now: FIXED_NOW });
    const updated = await updateTask(user.id, b.id, { dependencyIds: [a.id, b.id, "missing-id", a.id] }, FIXED_NOW);
    expect(updated.dependencies).toHaveLength(1);
    expect(updated.dependencies[0].dependsOnId).toBe(a.id);
  });

  it("does not log an event when nothing actually changes", async () => {
    const task = await createTask(user.id, { title: "No-op" }, { now: FIXED_NOW });
    const eventCount = task.events.length;
    const unchanged = await updateTask(user.id, task.id, {}, FIXED_NOW);
    expect(unchanged.events).toHaveLength(eventCount);
  });
});

describe("Versioned valuations and overrides", () => {
  let user: CurrentUser;
  beforeEach(async () => {
    user = await ensureDefaultUser();
  });

  it("creates a new valuation version and keeps exactly one current record", async () => {
    const task = await createTask(
      user.id,
      { title: "Pay bill", estimatedMinutes: 10, valuation: { confirmedPenaltyMinor: 20_000 } },
      { now: FIXED_NOW }
    );

    const updated = await updateValuation(
      user.id,
      task.id,
      { confirmedPenaltyMinor: 50_000, lossProbability: 0.4, assumptions: ["Penalty doubled after reminder"] },
      FIXED_NOW,
      { source: "ai_suggestion", note: "Adjusted from Prism assessment" }
    );

    expect(updated.valuations).toHaveLength(2);
    const current = updated.valuations.filter((v) => v.isCurrent);
    expect(current).toHaveLength(1);
    expect(current[0].version).toBe(2);
    expect(current[0].confirmedPenaltyMinor).toBe(50_000);
    expect(current[0].lossProbability).toBe(0.4);
    expect(current[0].source).toBe("ai_suggestion");
    expect(current[0].estimatedMinutes).toBe(10);
    const previous = updated.valuations.find((v) => v.version === 1)!;
    expect(previous.isCurrent).toBe(false);
    expect(previous.confirmedPenaltyMinor).toBe(20_000);
    expect(updated.assumptionsList).toEqual(["Penalty doubled after reminder"]);

    const event = updated.events.find((e) => e.type === "valuation_updated")!;
    expect(event.message).toBe("Adjusted from Prism assessment");
    expect(event.data).toMatchObject({ version: 2 });
  });

  it("refuses valuation edits on closed tasks", async () => {
    const task = await createTask(user.id, { title: "Close me" }, { now: FIXED_NOW });
    await recordOutcome(user.id, task.id, { outcome: "completed" }, FIXED_NOW);
    const error = await expectAppError(updateValuation(user.id, task.id, { confirmedPenaltyMinor: 100 }, FIXED_NOW), "CONFLICT", 409);
    expect(error.message).toContain("closed");
  });

  it("sets and clears a priority override and reflects it in ranking", async () => {
    const task = await createTask(user.id, { title: "Low value chore" }, { now: FIXED_NOW });
    const other = await createTask(
      user.id,
      { title: "Urgent bill", deadline: "2026-01-11", valuation: { confirmedPenaltyMinor: 100_000 } },
      { now: FIXED_NOW }
    );

    const before = await getRankedTasks(user.id, FIXED_NOW);
    expect(before[0].taskId).toBe(other.id);

    const overridden = await setPriorityOverride(user.id, task.id, { score: 90, reason: "Family asked" }, FIXED_NOW);
    expect(overridden.overrideScore).toBe(90);
    expect(overridden.overrideReason).toBe("Family asked");
    expect(overridden.events.find((e) => e.type === "override_set")!.message).toBe("Priority overridden to 90: Family asked");

    const ranked = await getRankedTasks(user.id, FIXED_NOW);
    const rankedTask = ranked.find((r) => r.taskId === task.id)!;
    expect(ranked[0].taskId).toBe(task.id);
    expect(rankedTask.overridden).toBe(true);
    expect(rankedTask.score).toBe(90);
    expect(rankedTask.reason).toContain("override");

    const cleared = await clearPriorityOverride(user.id, task.id, FIXED_NOW);
    expect(cleared.overrideScore).toBeNull();
    expect(cleared.overrideReason).toBeNull();
    expect(cleared.events.some((e) => e.type === "override_cleared")).toBe(true);

    const reranked = await getRankedTasks(user.id, FIXED_NOW);
    const afterClear = reranked.find((r) => r.taskId === task.id)!;
    expect(afterClear.overridden).toBe(false);
    expect(afterClear.score).toBe(afterClear.computedScore);
    expect(reranked[0].taskId).toBe(other.id);
  });
});

describe("Completion, abandonment, and reopening", () => {
  let user: CurrentUser;
  beforeEach(async () => {
    user = await ensureDefaultUser();
  });

  it("completes a task with the default completion dividend and cancels reminders", async () => {
    const task = await createTask(
      user.id,
      {
        title: "Submit assignment",
        deadline: "2026-01-15",
        estimatedMinutes: 60,
        valuation: {
          confirmedBenefitMinor: 100_000,
          confirmedPenaltyMinor: 30_000,
          timeOverheadMinutes: 15,
          mentalLoad: 80
        }
      },
      { now: FIXED_NOW }
    );

    const done = await recordOutcome(user.id, task.id, { outcome: "completed", actualMinutes: 90 }, FIXED_NOW);

    expect(done.status).toBe("completed");
    expect(done.economicState).toBe("asset");
    expect(done.completedAt?.toISOString()).toBe(FIXED_NOW.toISOString());
    expect(done.actualMinutes).toBe(90);
    expect(done.completionRecords).toHaveLength(1);

    const record = done.completionRecords[0];
    expect(record.outcome).toBe("completed");
    expect(record.isVoided).toBe(false);
    expect(record.actualMinutes).toBe(90);
    expect(record.verifiedValueMinor).toBe(130_000);
    expect(record.timeSavedMinutes).toBe(15);
    expect(record.opportunitiesUnlocked).toBe(0);
    expect(record.reusableAssets).toBe(0);
    expect(record.mentalLoadReduced).toBe(80);
    expect(record.expectedUpsideSnapshotMinor).toBe(100_000);
    // The confirmed penalty is still avoidable at completion time, so the risk snapshot is only probability-weighted exposure.
    expect(record.expectedRiskSnapshotMinor).toBe(0);
    expect(record.confirmedPenaltySnapshotMinor).toBe(30_000);

    const event = done.events.find((e) => e.type === "completed")!;
    expect(event.data).toMatchObject({ verifiedValueMinor: 130_000, timeSavedMinutes: 15, mentalLoadReduced: 80 });

    expect(done.reminders.every((r) => r.status === "cancelled")).toBe(true);

    await expectAppError(recordOutcome(user.id, task.id, { outcome: "completed" }, FIXED_NOW), "CONFLICT", 409);
  });

  it("allows overriding the completion dividend and records newly unlocked dependents", async () => {
    const prerequisite = await createTask(
      user.id,
      { title: "Get the form signed", valuation: { potentialBenefitMinor: 50_000, successProbability: 0.5 } },
      { now: FIXED_NOW }
    );
    await createTask(user.id, { title: "Submit the form", dependencyIds: [prerequisite.id] }, { now: FIXED_NOW });

    const done = await recordOutcome(
      user.id,
      prerequisite.id,
      {
        outcome: "completed",
        actualMinutes: 12,
        verifiedValueMinor: 5_000,
        timeSavedMinutes: 3,
        opportunitiesUnlocked: 2,
        reusableAssets: 1,
        mentalLoadReduced: 10,
        verifiedOutcome: "Signed copy on desk",
        notes: "Took less time than expected"
      },
      FIXED_NOW
    );
    const record = done.completionRecords[0];
    expect(record.verifiedValueMinor).toBe(5_000);
    expect(record.timeSavedMinutes).toBe(3);
    expect(record.opportunitiesUnlocked).toBe(2);
    expect(record.reusableAssets).toBe(1);
    expect(record.mentalLoadReduced).toBe(10);
    expect(record.verifiedOutcome).toBe("Signed copy on desk");
    expect(record.notes).toBe("Took less time than expected");

    // With the default dividend, completing the prerequisite would count 1 unlocked dependent.
    const second = await createTask(
      user.id,
      { title: "Unlock default", valuation: { confirmedBenefitMinor: 1_000 } },
      { now: FIXED_NOW }
    );
    await createTask(user.id, { title: "Depends on second", dependencyIds: [second.id] }, { now: FIXED_NOW });
    const doneSecond = await recordOutcome(user.id, second.id, { outcome: "completed" }, FIXED_NOW);
    expect(doneSecond.completionRecords[0].opportunitiesUnlocked).toBe(1);
  });

  it("records partial progress without closing the task", async () => {
    const task = await createTask(user.id, { title: "Write essay", deadline: "2026-01-12" }, { now: FIXED_NOW });
    const partial = await recordOutcome(
      user.id,
      task.id,
      { outcome: "partially_completed", actualMinutes: 20, verifiedValueMinor: 5_000, notes: "Half done" },
      FIXED_NOW
    );

    expect(partial.status).toBe("in_progress");
    expect(partial.economicState).toBe("in_progress");
    expect(partial.actualMinutes).toBe(20);
    expect(partial.completedAt).toBeNull();
    expect(partial.completionRecords).toHaveLength(1);
    expect(partial.completionRecords[0].outcome).toBe("partially_completed");
    expect(partial.completionRecords[0].verifiedValueMinor).toBe(5_000);
    expect(partial.completionRecords[0].actualMinutes).toBe(20);
    expect(partial.events.find((e) => e.type === "partially_completed")!.message).toBe("Partial progress recorded: Half done");

    // The task is still open and can be completed later.
    const done = await recordOutcome(user.id, task.id, { outcome: "completed", actualMinutes: 25 }, FIXED_NOW);
    expect(done.status).toBe("completed");
    expect(done.actualMinutes).toBe(45);
    expect(done.completionRecords).toHaveLength(2);
  });

  it("marks a task blocked with a blocker note and waiting state", async () => {
    const task = await createTask(user.id, { title: "Get refund" }, { now: FIXED_NOW });
    const blocked = await recordOutcome(user.id, task.id, { outcome: "blocked", blocker: "Waiting for landlord's signature" }, FIXED_NOW);
    expect(blocked.status).toBe("blocked");
    expect(blocked.blockersList).toContain("Waiting for landlord's signature");
    expect(blocked.events.find((e) => e.type === "blocked")!.data).toMatchObject({ blocker: "Waiting for landlord's signature" });

    const waiting = await recordOutcome(user.id, task.id, { outcome: "waiting", waitingFor: "Bank response" }, FIXED_NOW);
    expect(waiting.status).toBe("waiting");
    expect(waiting.events.find((e) => e.type === "waiting")!.data).toMatchObject({ waitingFor: "Bank response" });
  });

  it("reschedules using postponeDays from the existing deadline or from now, incrementing postponeCount", async () => {
    const task = await createTask(
      user.id,
      { title: "Renew insurance", deadline: "2026-01-15", valuation: { confirmedPenaltyMinor: 50_000 } },
      { now: FIXED_NOW }
    );
    const postponed = await recordOutcome(user.id, task.id, { outcome: "rescheduled", postponeDays: 5, reason: "Waiting on documents" }, FIXED_NOW);

    expect(postponed.status).toBe("open");
    expect(postponed.deadline?.toISOString()).toBe("2026-01-20T23:59:59.999Z");
    expect(postponed.postponeCount).toBe(1);
    expect(postponed.lastPostponedAt?.toISOString()).toBe(FIXED_NOW.toISOString());
    const event = postponed.events.find((e) => e.type === "rescheduled")!;
    expect(event.message).toContain("Rescheduled from");
    expect(event.data).toMatchObject({
      oldDeadline: "2026-01-15T23:59:59.999Z",
      newDeadline: "2026-01-20T23:59:59.999Z",
      reason: "Waiting on documents"
    });

    const noDeadline = await createTask(user.id, { title: "Undated task" }, { now: FIXED_NOW });
    const shifted = await recordOutcome(user.id, noDeadline.id, { outcome: "rescheduled", postponeDays: 3 }, FIXED_NOW);
    expect(shifted.deadline?.toISOString()).toBe("2026-01-13T09:00:00.000Z");
    expect(shifted.postponeCount).toBe(1);

    const explicit = await recordOutcome(user.id, noDeadline.id, { outcome: "rescheduled", newDeadline: "2026-02-01" }, FIXED_NOW);
    expect(explicit.deadline?.toISOString()).toBe("2026-02-01T23:59:59.999Z");
    expect(explicit.postponeCount).toBe(2);

    await expectAppError(recordOutcome(user.id, noDeadline.id, { outcome: "rescheduled" }, FIXED_NOW), "BAD_REQUEST", 400);
  });

  it("abandons a task as a write-off and keeps its history", async () => {
    const task = await createTask(
      user.id,
      { title: "Old course", deadline: "2026-01-12", estimatedMinutes: 30, valuation: { confirmedPenaltyMinor: 20_000 } },
      { now: FIXED_NOW }
    );
    const abandoned = await abandonTask(user.id, task.id, { reason: "No longer needed", notes: "Switched courses", actualMinutes: 10 }, FIXED_NOW);

    expect(abandoned.status).toBe("abandoned");
    expect(abandoned.economicState).toBe("written_off");
    expect(abandoned.abandonedAt?.toISOString()).toBe(FIXED_NOW.toISOString());
    expect(abandoned.actualMinutes).toBe(10);
    expect(abandoned.completionRecords).toHaveLength(1);
    expect(abandoned.completionRecords[0]).toMatchObject({
      outcome: "abandoned",
      verifiedValueMinor: 0,
      reason: "No longer needed",
      notes: "Switched courses",
      isVoided: false,
      actualMinutes: 10
    });
    expect(abandoned.reminders.every((r) => r.status === "cancelled")).toBe(true);
    const event = abandoned.events.find((e) => e.type === "abandoned")!;
    expect(event.message).toBe("Written off: No longer needed");

    await expectAppError(abandonTask(user.id, task.id, {}, FIXED_NOW), "CONFLICT", 409);
  });

  it("reopens an abandoned task, voids old records, and refuses invalid transitions", async () => {
    const task = await createTask(user.id, { title: "Reopen me" }, { now: FIXED_NOW });
    await expectAppError(reopenTask(user.id, task.id, FIXED_NOW), "CONFLICT", 409);

    await abandonTask(user.id, task.id, { reason: "Gave up" }, FIXED_NOW);
    const reopened = await reopenTask(user.id, task.id, FIXED_NOW);

    expect(reopened.status).toBe("open");
    expect(reopened.abandonedAt).toBeNull();
    expect(reopened.completedAt).toBeNull();
    expect(reopened.completionRecords).toHaveLength(1);
    expect(reopened.completionRecords[0].isVoided).toBe(true);
    expect(reopened.events.some((e) => e.type === "reopened")).toBe(true);

    const again = await abandonTask(user.id, task.id, {}, FIXED_NOW);
    expect(again.completionRecords.filter((r) => !r.isVoided)).toHaveLength(1);
    expect(again.completionRecords.filter((r) => r.isVoided)).toHaveLength(1);
  });

  it("voids a completion on reopen so a re-completion does not double count", async () => {
    const task = await createTask(user.id, { title: "Double count check", valuation: { confirmedBenefitMinor: 10_000 } }, { now: FIXED_NOW });
    await recordOutcome(user.id, task.id, { outcome: "completed" }, FIXED_NOW);
    await reopenTask(user.id, task.id, FIXED_NOW);
    const second = await recordOutcome(user.id, task.id, { outcome: "completed" }, FIXED_NOW);

    expect(second.status).toBe("completed");
    expect(second.completionRecords).toHaveLength(2);
    const live = second.completionRecords.filter((r) => !r.isVoided);
    expect(live).toHaveLength(1);
    expect(live[0].verifiedValueMinor).toBe(10_000);
    expect(second.completionRecords.filter((r) => r.isVoided)).toHaveLength(1);
  });
});

describe("Evidence and deletion", () => {
  let user: CurrentUser;
  beforeEach(async () => {
    user = await ensureDefaultUser();
  });

  it("adds manual evidence and links orphaned evidence to a task", async () => {
    const task = await createTask(user.id, { title: "Dispute charge" }, { now: FIXED_NOW });
    const withEvidence = await addManualEvidence(user.id, task.id, { title: "Bank statement", kind: "bill", contentText: "Charge of Rs 500" }, FIXED_NOW);
    expect(withEvidence.evidence).toHaveLength(1);
    expect(withEvidence.evidence[0]).toMatchObject({ title: "Bank statement", kind: "bill", source: "manual", status: "stored", taskId: task.id });
    expect(withEvidence.events.find((e) => e.type === "evidence_added")!.message).toBe("Evidence added: Bank statement");

    const orphan = await prisma.evidence.create({
      data: { userId: user.id, kind: "text", title: "Referral letter", contentText: "Please find attached", source: "capture", status: "stored" }
    });
    const linked = await linkEvidence(user.id, task.id, orphan.id, FIXED_NOW);
    expect(linked.evidence.map((e) => e.title)).toEqual(expect.arrayContaining(["Bank statement", "Referral letter"]));
    const stored = await prisma.evidence.findUniqueOrThrow({ where: { id: orphan.id } });
    expect(stored.taskId).toBe(task.id);
    expect(linked.events.find((e) => e.message === "Evidence linked: Referral letter")).toBeTruthy();

    await expectAppError(linkEvidence(user.id, task.id, "missing-evidence", FIXED_NOW), "NOT_FOUND", 404);
  });

  it("deletes only tasks without completion history", async () => {
    const plain = await createTask(user.id, { title: "Temporary" }, { now: FIXED_NOW });
    await deleteTask(user.id, plain.id);
    expect(await prisma.task.findUnique({ where: { id: plain.id } })).toBeNull();
    await expectAppError(deleteTask(user.id, "missing-id"), "NOT_FOUND", 404);

    const completed = await createTask(user.id, { title: "Finished" }, { now: FIXED_NOW });
    await recordOutcome(user.id, completed.id, { outcome: "completed" }, FIXED_NOW);
    const error = await expectAppError(deleteTask(user.id, completed.id), "CONFLICT", 409);
    expect(error.message).toContain("cannot be deleted");

    const partial = await createTask(user.id, { title: "Half" }, { now: FIXED_NOW });
    await recordOutcome(user.id, partial.id, { outcome: "partially_completed" }, FIXED_NOW);
    await expectAppError(deleteTask(user.id, partial.id), "CONFLICT", 409);
  });
});
