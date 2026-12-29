import { prisma } from "../src/lib/db";
import { ensureDefaultUser } from "../src/lib/auth";
import { createTask, type CreateTaskInput } from "../src/lib/tasks/service";
import { createRecurrence } from "../src/lib/recurrences/service";

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

function at(now: Date, days: number, hours = 0): string {
  return new Date(now.getTime() + days * DAY_MS + hours * HOUR_MS).toISOString();
}

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function demoTaskDrafts(now: Date): CreateTaskInput[] {
  const illustrative = "Illustrative demo data seeded to show how LATER models delays. Edit or delete freely.";

  return [
    {
      title: "Pay electricity bill",
      description:
        "Illustrative demo bill: pay before the due date to avoid the late fee. Replace the amounts with your real bill or capture one from a document.",
      category: "finance_bills",
      deadline: at(now, 5, 3),
      estimatedMinutes: 10,
      urgencyOverride: 4,
      importance: 5,
      energyRequired: "low",
      delayingHasCost: true,
      isIllustrative: true,
      valuation: {
        confirmedPenaltyMinor: 20_000,
        potentialLossMinor: 0,
        lossProbability: 0,
        confirmedBenefitMinor: 0,
        potentialBenefitMinor: 0,
        successProbability: 0,
        completionCostMoneyMinor: 0,
        estimatedMinutes: 10,
        mentalLoad: 40,
        energyRequired: "low",
        confidence: 0.9,
        assumptions: ["Demo: a fixed Rs 200 late fee applies once the due date passes.", illustrative],
        isIllustrative: true
      }
    },
    {
      title: "Finish DBMS assignment",
      description:
        "Illustrative demo assignment due in 3 days. Break it into the first small step and start before the deadline pressure compounds.",
      category: "study_learning",
      deadline: at(now, 3, 5),
      estimatedMinutes: 150,
      urgencyOverride: 5,
      importance: 4,
      energyRequired: "high",
      delayingHasCost: true,
      isIllustrative: true,
      valuation: {
        confirmedPenaltyMinor: 150_000,
        potentialLossMinor: 200_000,
        lossProbability: 0.4,
        confirmedBenefitMinor: 0,
        potentialBenefitMinor: 300_000,
        successProbability: 0.7,
        completionCostMoneyMinor: 0,
        estimatedMinutes: 150,
        timeOverheadMinutes: 15,
        mentalLoad: 70,
        energyRequired: "high",
        dailyDelayCostMinor: 0,
        delayRiskProbabilityPerDay: 0.05,
        delayUpsideDecayPerDay: 0.08,
        upsideLostAfterDeadline: false,
        confidence: 0.7,
        assumptions: [
          "Demo: resubmission costs Rs 1,500 and late work risks part of the marks (Rs 2,000 at 40% chance).",
          "Demo: doing it well is estimated to be worth Rs 3,000 for the course outcome (70% chance).",
          illustrative
        ],
        isIllustrative: true
      }
    },
    {
      title: "Clean and tidy the room",
      description: "Illustrative demo task with no direct financial penalty. It still carries mental load and takes time to finish.",
      category: "home",
      deadline: null,
      estimatedMinutes: 45,
      urgencyOverride: 2,
      importance: 3,
      energyRequired: "medium",
      delayingHasCost: false,
      isIllustrative: true,
      valuation: {
        confirmedPenaltyMinor: 0,
        potentialLossMinor: 0,
        lossProbability: 0,
        confirmedBenefitMinor: 0,
        potentialBenefitMinor: 0,
        successProbability: 0,
        completionCostMoneyMinor: 0,
        estimatedMinutes: 45,
        mentalLoad: 55,
        energyRequired: "medium",
        confidence: 0.8,
        assumptions: ["Demo: no direct financial consequence; the cost of waiting is mental load and lost time, not money.", illustrative],
        isIllustrative: true
      }
    },
    {
      title: "Call family member",
      description: "Illustrative demo relationship task. No deadline and no money attached, but neglecting it has a real cost.",
      category: "relationships",
      deadline: null,
      estimatedMinutes: 20,
      urgencyOverride: 2,
      importance: 4,
      energyRequired: "low",
      delayingHasCost: false,
      isIllustrative: true,
      valuation: {
        confirmedPenaltyMinor: 0,
        potentialLossMinor: 0,
        lossProbability: 0,
        confirmedBenefitMinor: 0,
        potentialBenefitMinor: 0,
        successProbability: 0,
        completionCostMoneyMinor: 0,
        estimatedMinutes: 20,
        mentalLoad: 25,
        energyRequired: "low",
        confidence: 0.85,
        assumptions: ["Demo: value is relational rather than financial, so all money fields are zero.", illustrative],
        isIllustrative: true
      }
    },
    {
      title: "Follow up with client",
      description:
        "Illustrative demo follow-up: waiting risks losing a potential deal. The upside decays and disappears after the deadline window.",
      category: "business_professional",
      deadline: at(now, 2, 4),
      estimatedMinutes: 25,
      urgencyOverride: 4,
      importance: 5,
      energyRequired: "medium",
      delayingHasCost: true,
      isIllustrative: true,
      valuation: {
        confirmedPenaltyMinor: 0,
        potentialLossMinor: 0,
        lossProbability: 0,
        confirmedBenefitMinor: 0,
        potentialBenefitMinor: 5_000_000,
        successProbability: 0.35,
        completionCostMoneyMinor: 0,
        estimatedMinutes: 25,
        timeOverheadMinutes: 5,
        mentalLoad: 50,
        energyRequired: "medium",
        dailyDelayCostMinor: 0,
        delayRiskProbabilityPerDay: 0.02,
        delayUpsideDecayPerDay: 0.05,
        upsideLostAfterDeadline: true,
        confidence: 0.5,
        assumptions: [
          "Demo: the opportunity is worth roughly Rs 50,000 if it closes (35% chance).",
          "Demo: waiting a day reduces the chance of closing by about 5% and the opportunity is lost after the deadline window.",
          illustrative
        ],
        isIllustrative: true
      }
    },
    {
      title: "Apply to internship",
      description:
        "Illustrative demo application closing in a week. The financial upside is large but uncertain, and procrastination quietly reduces the odds.",
      category: "career",
      deadline: at(now, 7, 6),
      estimatedMinutes: 90,
      urgencyOverride: 3,
      importance: 5,
      energyRequired: "high",
      delayingHasCost: true,
      isIllustrative: true,
      valuation: {
        confirmedPenaltyMinor: 0,
        potentialLossMinor: 0,
        lossProbability: 0,
        confirmedBenefitMinor: 0,
        potentialBenefitMinor: 10_000_000,
        successProbability: 0.15,
        completionCostMoneyMinor: 0,
        estimatedMinutes: 90,
        timeOverheadMinutes: 10,
        mentalLoad: 60,
        energyRequired: "high",
        dailyDelayCostMinor: 0,
        delayRiskProbabilityPerDay: 0.01,
        delayUpsideDecayPerDay: 0.04,
        upsideLostAfterDeadline: true,
        confidence: 0.4,
        assumptions: [
          "Demo: the internship is worth about Rs 1,00,000 (15% chance of landing it).",
          "Demo: delay decay is a guess; edit it to match your own judgment.",
          illustrative
        ],
        isIllustrative: true
      }
    }
  ];
}

function nextMonthlyRun(now: Date, dayOfMonth: number): Date {
  const candidate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), dayOfMonth, 9, 0, 0));
  if (candidate.getTime() <= now.getTime()) {
    candidate.setUTCMonth(candidate.getUTCMonth() + 1);
  }
  return candidate;
}

async function main(): Promise<void> {
  const now = new Date();
  const user = await ensureDefaultUser();

  const existingSeedTasks = await prisma.task.count({ where: { userId: user.id, source: "seed" } });
  if (existingSeedTasks > 0) {
    console.log(`Seed: ${existingSeedTasks} illustrative task(s) already exist for ${user.email ?? user.id}; skipping task seeding.`);
  } else {
    const drafts = demoTaskDrafts(now);
    for (const draft of drafts) {
      const task = await createTask(user.id, draft, { source: "seed", now, actor: "seed" });
      console.log(`Seed: created task "${task.title}" (${task.category}, deadline ${task.deadline ? task.deadline.toISOString() : "none"})`);
    }
  }

  const recurrenceTitle = "Credit card bill";
  const existingRecurrence = await prisma.recurrence.findFirst({ where: { userId: user.id, title: recurrenceTitle } });
  if (existingRecurrence) {
    console.log(`Seed: recurrence "${recurrenceTitle}" already exists (next run ${existingRecurrence.nextRunAt.toISOString()}); skipping.`);
  } else {
    const nextRun = nextMonthlyRun(now, 5);
    const result = await createRecurrence(
      user.id,
      {
        title: recurrenceTitle,
        description: "Illustrative demo recurring bill: a fixed Rs 500 late fee applies if it is not paid by the run date.",
        category: "finance_bills",
        frequency: "monthly",
        interval: 1,
        dayOfMonth: 5,
        startAt: isoDate(nextRun),
        estimatedMinutes: 10,
        deadlineOffsetDays: 0,
        valuationTemplate: {
          confirmedPenaltyMinor: 50_000,
          mentalLoad: 35,
          confidence: 0.8,
          assumptions: ["Demo: fixed Rs 500 late fee per missed occurrence.", "Illustrative demo data seeded to show how recurrences work."],
          isIllustrative: true
        },
        generateNow: false
      },
      now
    );
    console.log(`Seed: created recurrence "${result.recurrence.title}" (monthly on day 5, next run ${result.recurrence.nextRunAt.toISOString()}).`);
  }

  const [taskCount, recurrenceCount] = await Promise.all([
    prisma.task.count({ where: { userId: user.id } }),
    prisma.recurrence.count({ where: { userId: user.id } })
  ]);
  console.log(`Seed complete. User ${user.email ?? user.id} now has ${taskCount} task(s) and ${recurrenceCount} recurrence(s).`);
  console.log("All seeded demo content is marked illustrative; it is safe to edit or delete.");
}

main()
  .catch((error) => {
    console.error("Seed failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
