import { afterAll, afterEach, beforeEach, vi } from "vitest";
import { prisma } from "@/lib/db";

const ORIGINAL_ENV = { ...process.env };

beforeEach(async () => {
  await prisma.$transaction([
    prisma.taskDependency.deleteMany(),
    prisma.completionRecord.deleteMany(),
    prisma.deliverable.deleteMany(),
    prisma.actionPlan.deleteMany(),
    prisma.reminder.deleteMany(),
    prisma.taskEvent.deleteMany(),
    prisma.valuation.deleteMany(),
    prisma.evidence.deleteMany(),
    prisma.aIAnalysis.deleteMany(),
    prisma.task.deleteMany(),
    prisma.recurrence.deleteMany(),
    prisma.dailyBudget.deleteMany(),
    prisma.userSettings.deleteMany(),
    prisma.user.deleteMany()
  ]);
});

afterEach(() => {
  vi.unstubAllGlobals();
  for (const key of Object.keys(process.env)) {
    if (!(key in ORIGINAL_ENV)) delete process.env[key];
  }
  Object.assign(process.env, ORIGINAL_ENV);
});

afterAll(async () => {
  await prisma.$disconnect();
});
