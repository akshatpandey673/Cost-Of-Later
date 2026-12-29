import { prisma } from "@/lib/db";
import { badRequest, notFound } from "@/lib/errors";
import type { z } from "zod";
import type { reminderCreateSchema, reminderUpdateSchema } from "@/lib/schemas";

export type ReminderCreateInput = z.infer<typeof reminderCreateSchema>;
export type ReminderUpdateInput = z.infer<typeof reminderUpdateSchema>;

function parseRemindAt(value: string): Date {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw badRequest(`Invalid remindAt: "${value}". Use an ISO date-time such as 2026-12-30T09:00:00.000Z.`);
  }
  return parsed;
}

export async function createReminder(userId: string, input: ReminderCreateInput, taskId?: string | null) {
  if (taskId) {
    const task = await prisma.task.findFirst({ where: { id: taskId, userId }, select: { id: true, title: true } });
    if (!task) throw notFound("Task not found");
    const remindAt = parseRemindAt(input.remindAt);
    return prisma.reminder.create({
      data: {
        userId,
        taskId: task.id,
        type: input.type ?? "custom",
        message: input.message ?? `Reminder: ${task.title}`,
        remindAt
      }
    });
  }
  return prisma.reminder.create({
    data: {
      userId,
      type: input.type ?? "custom",
      message: input.message ?? "Reminder",
      remindAt: parseRemindAt(input.remindAt)
    }
  });
}

export async function listReminders(userId: string, opts: { status?: string; taskId?: string; from?: Date; to?: Date } = {}) {
  return prisma.reminder.findMany({
    where: {
      userId,
      ...(opts.status ? { status: opts.status } : {}),
      ...(opts.taskId ? { taskId: opts.taskId } : {}),
      ...(opts.from || opts.to
        ? { remindAt: { ...(opts.from ? { gte: opts.from } : {}), ...(opts.to ? { lte: opts.to } : {}) } }
        : {})
    },
    orderBy: { remindAt: "asc" },
    include: { task: { select: { id: true, title: true, status: true, deadline: true } } }
  });
}

export async function updateReminder(userId: string, reminderId: string, input: ReminderUpdateInput) {
  const existing = await prisma.reminder.findFirst({ where: { id: reminderId, userId } });
  if (!existing) throw notFound("Reminder not found");
  return prisma.reminder.update({ where: { id: reminderId }, data: { status: input.status } });
}

export async function deleteReminder(userId: string, reminderId: string): Promise<void> {
  const existing = await prisma.reminder.findFirst({ where: { id: reminderId, userId } });
  if (!existing) throw notFound("Reminder not found");
  await prisma.reminder.delete({ where: { id: reminderId } });
}

/**
 * Local reminder delivery: marks due scheduled reminders as sent and writes a
 * task event so the delivery can be inspected later. LATER has no external push
 * channel; reminders appear in the daily brief and dashboard after delivery.
 */
export async function deliverDueReminders(userId: string, now: Date = new Date()) {
  const due = await prisma.reminder.findMany({
    where: { userId, status: "scheduled", remindAt: { lte: now } },
    orderBy: { remindAt: "asc" },
    take: 100
  });
  if (due.length === 0) return [];
  await prisma.$transaction(
    due.map((reminder) =>
      prisma.reminder.update({ where: { id: reminder.id }, data: { status: "sent", sentAt: now } })
    )
  );
  const taskReminders = due.filter((r) => r.taskId);
  if (taskReminders.length > 0) {
    await prisma.taskEvent.createMany({
      data: taskReminders.map((r) => ({
        userId,
        taskId: r.taskId as string,
        type: "reminder_sent",
        message: r.message,
        actor: "system"
      }))
    });
  }
  return due;
}
