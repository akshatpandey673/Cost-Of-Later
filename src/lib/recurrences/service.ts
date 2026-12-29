import { prisma } from "@/lib/db";
import { badRequest, notFound } from "@/lib/errors";
import { DAY_MS, addDays, addMonthsClamped } from "@/lib/dates";
import { createTask, type CreateTaskInput } from "@/lib/tasks/service";
import type { z } from "zod";
import type { recurrenceCreateSchema, recurrenceUpdateSchema } from "@/lib/schemas";
import type { RecurrenceFrequency } from "@/lib/types";

export type RecurrenceCreateInput = z.infer<typeof recurrenceCreateSchema>;
export type RecurrenceUpdateInput = z.infer<typeof recurrenceUpdateSchema>;

const MAX_CATCHUP_OCCURRENCES = 12;

function parseStartAt(value: string | undefined, fallback: Date): Date {
  if (!value || !value.trim()) return fallback;
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const date = new Date(`${trimmed}T09:00:00.000Z`);
    if (Number.isNaN(date.getTime())) throw badRequest(`Invalid startAt date: "${value}". Use YYYY-MM-DD.`);
    return date;
  }
  const date = new Date(trimmed);
  if (Number.isNaN(date.getTime())) throw badRequest(`Invalid startAt: "${value}". Use YYYY-MM-DD or an ISO date-time.`);
  return date;
}

export interface RunRule {
  frequency: RecurrenceFrequency | string;
  interval: number;
  dayOfWeek: number | null;
  dayOfMonth: number | null;
}

/** First occurrence on or after `start`, aligned to the weekly/monthly rule. */
export function computeInitialRun(start: Date, rule: RunRule): Date {
  const interval = Math.max(1, rule.interval);
  if (rule.frequency === "weekly") {
    if (rule.dayOfWeek === null || rule.dayOfWeek === undefined) return new Date(start);
    const result = new Date(start);
    const diff = (rule.dayOfWeek - result.getUTCDay() + 7) % 7;
    result.setUTCDate(result.getUTCDate() + diff);
    return result;
  }
  if (rule.frequency === "monthly") {
    if (rule.dayOfMonth === null || rule.dayOfMonth === undefined) return new Date(start);
    return addMonthsClamped(start, 0, rule.dayOfMonth);
  }
  if (rule.frequency === "yearly") {
    if (rule.dayOfMonth === null || rule.dayOfMonth === undefined) return new Date(start);
    return addMonthsClamped(start, 0, rule.dayOfMonth);
  }
  // daily
  void interval;
  return new Date(start);
}

/** Next occurrence strictly after `current`. */
export function advanceRun(current: Date, rule: RunRule): Date {
  const interval = Math.max(1, rule.interval);
  switch (rule.frequency) {
    case "daily":
      return addDays(current, interval);
    case "weekly": {
      if (rule.dayOfWeek === null || rule.dayOfWeek === undefined) return addDays(current, 7 * interval);
      const result = addDays(current, 7 * interval);
      const diff = (rule.dayOfWeek - result.getUTCDay() + 7) % 7;
      return addDays(result, diff);
    }
    case "monthly":
      return addMonthsClamped(current, interval, rule.dayOfMonth ?? undefined);
    case "yearly":
      return addMonthsClamped(current, 12 * interval, rule.dayOfMonth ?? undefined);
    default:
      return addDays(current, interval);
  }
}

function recurrenceRule(recurrence: { frequency: string; interval: number; dayOfWeek: number | null; dayOfMonth: number | null }): RunRule {
  return {
    frequency: recurrence.frequency,
    interval: recurrence.interval,
    dayOfWeek: recurrence.dayOfWeek,
    dayOfMonth: recurrence.dayOfMonth
  };
}

function templateToValuation(template: string | null): CreateTaskInput["valuation"] | undefined {
  if (!template) return undefined;
  try {
    const parsed: unknown = JSON.parse(template);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as CreateTaskInput["valuation"];
    return undefined;
  } catch {
    return undefined;
  }
}

function serializeValuationTemplate(value: RecurrenceCreateInput["valuationTemplate"] | RecurrenceUpdateInput["valuationTemplate"]): string | null {
  if (value === undefined) return null;
  return JSON.stringify(value);
}

export function occurrenceDeadline(runAt: Date, deadlineOffsetDays: number): string {
  return new Date(runAt.getTime() + Math.max(0, deadlineOffsetDays) * DAY_MS).toISOString();
}

export function occurrenceKeyFor(recurrenceId: string, runAt: Date): string {
  return `${recurrenceId}:${runAt.toISOString()}`;
}

async function generateOccurrence(
  recurrence: {
    id: string;
    userId: string;
    title: string;
    description: string;
    category: string;
    estimatedMinutes: number | null;
    deadlineOffsetDays: number;
    valuationTemplate: string | null;
  },
  runAt: Date,
  now: Date
): Promise<{ created: boolean; taskId: string | null }> {
  const key = occurrenceKeyFor(recurrence.id, runAt);
  const existing = await prisma.task.findFirst({ where: { userId: recurrence.userId, occurrenceKey: key }, select: { id: true } });
  if (existing) return { created: false, taskId: existing.id };

  const valuation = templateToValuation(recurrence.valuationTemplate);
  const draft: CreateTaskInput = {
    title: recurrence.title,
    description: recurrence.description || undefined,
    category: recurrence.category as CreateTaskInput["category"],
    deadline: occurrenceDeadline(runAt, recurrence.deadlineOffsetDays),
    estimatedMinutes: recurrence.estimatedMinutes,
    ...(valuation ? { valuation } : {})
  };
  const task = await createTask(recurrence.userId, draft, { source: "recurrence", now });
  await prisma.task.update({ where: { id: task.id }, data: { recurrenceId: recurrence.id, occurrenceKey: key } });
  return { created: true, taskId: task.id };
}

export async function listRecurrences(userId: string) {
  return prisma.recurrence.findMany({
    where: { userId },
    orderBy: [{ active: "desc" }, { nextRunAt: "asc" }],
    include: { _count: { select: { tasks: true } } }
  });
}

export async function getRecurrence(userId: string, recurrenceId: string) {
  const recurrence = await prisma.recurrence.findFirst({ where: { id: recurrenceId, userId } });
  if (!recurrence) throw notFound("Recurrence");
  return recurrence;
}

export async function createRecurrence(userId: string, input: RecurrenceCreateInput, now: Date = new Date()) {
  const interval = input.interval ?? 1;
  const rule: RunRule = {
    frequency: input.frequency,
    interval,
    dayOfWeek: input.dayOfWeek ?? null,
    dayOfMonth: input.dayOfMonth ?? null
  };
  const start = parseStartAt(input.startAt, now);
  const firstRun = computeInitialRun(start, rule);
  const generateNow = input.generateNow ?? true;

  const recurrence = await prisma.recurrence.create({
    data: {
      userId,
      title: input.title,
      description: input.description ?? "",
      category: input.category ?? "other",
      frequency: input.frequency,
      interval,
      dayOfWeek: rule.dayOfWeek,
      dayOfMonth: rule.dayOfMonth,
      nextRunAt: generateNow ? advanceRun(firstRun, rule) : firstRun,
      estimatedMinutes: input.estimatedMinutes ?? null,
      deadlineOffsetDays: input.deadlineOffsetDays ?? 0,
      valuationTemplate: serializeValuationTemplate(input.valuationTemplate),
      active: true
    }
  });

  let initialTaskId: string | null = null;
  let createdFirst = false;
  if (generateNow) {
    const outcome = await generateOccurrence(recurrence, firstRun, now);
    initialTaskId = outcome.taskId;
    createdFirst = outcome.created;
    await prisma.recurrence.update({ where: { id: recurrence.id }, data: { lastRunAt: now } });
  }

  const fresh = await getRecurrence(userId, recurrence.id);
  return { recurrence: fresh, initialTaskId, createdFirst };
}

export async function updateRecurrence(userId: string, recurrenceId: string, patch: RecurrenceUpdateInput) {
  const existing = await getRecurrence(userId, recurrenceId);
  const data: Record<string, unknown> = {};
  if (patch.title !== undefined) data.title = patch.title;
  if (patch.description !== undefined) data.description = patch.description;
  if (patch.category !== undefined) data.category = patch.category;
  if (patch.frequency !== undefined) data.frequency = patch.frequency;
  if (patch.interval !== undefined) data.interval = patch.interval;
  if (patch.dayOfWeek !== undefined) data.dayOfWeek = patch.dayOfWeek;
  if (patch.dayOfMonth !== undefined) data.dayOfMonth = patch.dayOfMonth;
  if (patch.estimatedMinutes !== undefined) data.estimatedMinutes = patch.estimatedMinutes;
  if (patch.deadlineOffsetDays !== undefined) data.deadlineOffsetDays = patch.deadlineOffsetDays;
  if (patch.active !== undefined) data.active = patch.active;
  if (patch.valuationTemplate !== undefined) data.valuationTemplate = serializeValuationTemplate(patch.valuationTemplate);
  if (patch.nextRunAt !== undefined) {
    const next = new Date(patch.nextRunAt);
    if (Number.isNaN(next.getTime())) throw badRequest(`Invalid nextRunAt: "${patch.nextRunAt}".`);
    data.nextRunAt = next;
  } else if (patch.frequency !== undefined || patch.interval !== undefined || patch.dayOfWeek !== undefined || patch.dayOfMonth !== undefined) {
    const rule = recurrenceRule({
      frequency: patch.frequency ?? existing.frequency,
      interval: patch.interval ?? existing.interval,
      dayOfWeek: patch.dayOfWeek !== undefined ? patch.dayOfWeek : existing.dayOfWeek,
      dayOfMonth: patch.dayOfMonth !== undefined ? patch.dayOfMonth : existing.dayOfMonth
    });
    const base = existing.nextRunAt.getTime() <= Date.now() ? new Date() : existing.nextRunAt;
    data.nextRunAt = computeInitialRun(base, rule);
  }
  return prisma.recurrence.update({ where: { id: recurrenceId }, data });
}

export async function deleteRecurrence(userId: string, recurrenceId: string): Promise<void> {
  await getRecurrence(userId, recurrenceId);
  await prisma.recurrence.delete({ where: { id: recurrenceId } });
}

export interface RecurrenceProcessResult {
  processed: number;
  tasksCreated: { recurrenceId: string; taskId: string; runAt: string }[];
  recurrences: { id: string; nextRunAt: Date; generated: number }[];
}

/**
 * Generates tasks for every active recurrence whose nextRunAt is due.
 * Idempotent: each occurrence has a recurrenceId + runAt occurrenceKey, and an
 * existing task with that key is never created twice.
 */
export async function processDueRecurrences(userId: string, now: Date = new Date()): Promise<RecurrenceProcessResult> {
  const due = await prisma.recurrence.findMany({
    where: { userId, active: true, nextRunAt: { lte: now } },
    orderBy: { nextRunAt: "asc" },
    take: 100
  });

  const result: RecurrenceProcessResult = { processed: 0, tasksCreated: [], recurrences: [] };

  for (const recurrence of due) {
    result.processed += 1;
    const rule = recurrenceRule(recurrence);
    let runAt = recurrence.nextRunAt;
    let generated = 0;
    let guard = 0;
    while (runAt.getTime() <= now.getTime() && guard < MAX_CATCHUP_OCCURRENCES) {
      guard += 1;
      const outcome = await generateOccurrence(recurrence, runAt, now);
      if (outcome.created && outcome.taskId) {
        generated += 1;
        result.tasksCreated.push({ recurrenceId: recurrence.id, taskId: outcome.taskId, runAt: runAt.toISOString() });
      }
      const next = advanceRun(runAt, rule);
      if (next.getTime() <= runAt.getTime()) {
        runAt = addDays(runAt, 1);
      } else {
        runAt = next;
      }
    }
    const updated = await prisma.recurrence.update({
      where: { id: recurrence.id },
      data: { nextRunAt: runAt, lastRunAt: now }
    });
    result.recurrences.push({ id: updated.id, nextRunAt: updated.nextRunAt, generated });
  }

  return result;
}
