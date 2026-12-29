import { prisma } from "@/lib/db";
import { DAY_MS, dayKey as toDayKey, parseDateOnly, startOfUtcDay } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { deriveEconomicState } from "@/lib/economics/engine";
import { getLedger } from "@/lib/economics/ledger";
import { valuationToInput, currentValuationOf } from "@/lib/priority";
import { getRankedTasksWithRecords } from "@/lib/priority";
import { localFirstAction, localActionPlan, tenMinuteSteps } from "@/lib/execution/localPlan";
import { getSettings } from "@/lib/settings";
import { deliverDueReminders } from "@/lib/reminders";
import { llmNarrateBrief, currentLlmModel } from "@/lib/sarvam/llm";
import { isServiceAvailable } from "@/lib/sarvam/config";
import type { RankedTaskWithRank } from "@/lib/ranking";
import type { TaskWithRankData } from "@/lib/priority";
import type { PlanStep } from "@/lib/sarvam/schemas";
import type { z } from "zod";
import type { dailyBriefRequestSchema } from "@/lib/schemas";
import type { EnergyLevel } from "@/lib/types";

export type DailyBriefRequest = z.infer<typeof dailyBriefRequestSchema>;

export interface BriefTask {
  taskId: string;
  title: string;
  category: string;
  status: string;
  economicState: string;
  deadline: Date | null;
  score: number;
  computedScore: number;
  overridden: boolean;
  rank: number;
  recommendation: RankedTaskWithRank["recommendation"];
  reason: string;
  estimatedMinutes: number | null;
  firstAction: string;
  firstActionMinutes: number;
  expectedUpsideMinor: number;
  expectedNetValueMinor: number;
  expectedRiskMinor: number;
  laterTaxMinor: number;
  delayConsequence: RankedTaskWithRank["delayConsequence"];
}

export interface BriefReminder {
  id: string;
  message: string;
  remindAt: Date;
  taskId: string | null;
  state: "due_now" | "upcoming";
}

export interface TenMinuteRescue extends BriefTask {
  windowMinutes: number;
  steps: PlanStep[];
}

export interface DailyBrief {
  mode: "standard" | "ten_minute";
  dayKey: string;
  date: string;
  generatedAt: string;
  currency: string;
  budget: {
    availableMinutes: number;
    energy: EnergyLevel;
    recordId: string;
    topPickMinutes: number | null;
    topPickFitsBudget: boolean;
  };
  counts: {
    open: number;
    atRisk: number;
    overdue: number;
    dueWithin3Days: number;
    reconsider: number;
  };
  highestValue: BriefTask | null;
  quickWin: BriefTask | null;
  timeSensitive: BriefTask | null;
  reconsider: BriefTask[];
  tenMinuteRescue: TenMinuteRescue | null;
  topTasks: BriefTask[];
  laterTax: {
    horizonDays: number;
    totalMinor: number;
    perDayMinor: number;
    upsideLostMinor: number;
    extraEffortMinutes: number;
    tasksAffected: number;
  };
  exposure: {
    confirmedRiskMinor: number;
    probabilityWeightedRiskMinor: number;
    totalExpectedRiskMinor: number;
  };
  actuals: { moneyMinor: number; timeSavedMinutes: number; completionCount: number; partialCount: number };
  reminders: BriefReminder[];
  narrative: string;
  narration: { text: string; source: "sarvam" | "local"; model: string | null };
  notes: string[];
  budgetRecord: { id: string; dayKey: string; availableMinutes: number; energyLevel: string; date: Date };
}

interface PlanMapEntry {
  firstAction: string;
  steps: PlanStep[];
}

function toBriefTask(ranked: RankedTaskWithRank, row: TaskWithRankData, plans: Map<string, PlanMapEntry>, now: Date): BriefTask {
  const plan = plans.get(row.id);
  let firstAction: string;
  let firstActionMinutes: number;
  if (plan) {
    const firstStep = plan.steps[0];
    firstAction = plan.firstAction;
    firstActionMinutes = firstStep ? firstStep.minutes : 5;
  } else {
    const local = localFirstAction({ title: row.title, description: row.description, category: row.category, estimatedMinutes: row.estimatedMinutes });
    firstAction = local.action;
    firstActionMinutes = local.minutes;
  }
  const valuation = valuationToInput(currentValuationOf(row));
  const economicState = deriveEconomicState({
    status: row.status,
    deadline: row.deadline,
    postponeCount: row.postponeCount,
    actualMinutes: row.actualMinutes,
    valuation,
    now
  });
  return {
    taskId: ranked.taskId,
    title: ranked.title,
    category: ranked.category,
    status: ranked.status,
    economicState,
    deadline: row.deadline,
    score: ranked.score,
    computedScore: ranked.computedScore,
    overridden: ranked.overridden,
    rank: ranked.rank,
    recommendation: ranked.recommendation,
    reason: ranked.reason,
    estimatedMinutes: ranked.estimatedMinutes,
    firstAction,
    firstActionMinutes,
    expectedUpsideMinor: ranked.expectedUpsideMinor,
    expectedNetValueMinor: ranked.expectedNetValueMinor,
    expectedRiskMinor: ranked.expectedRiskMinor,
    laterTaxMinor: ranked.laterTaxMinor,
    delayConsequence: ranked.delayConsequence
  };
}

function pickQuickWin(tasks: BriefTask[], availableMinutes: number, excludeId: string | null): BriefTask | null {
  const limit = Math.max(5, Math.min(15, availableMinutes));
  const short = tasks.filter((t) => (t.estimatedMinutes ?? Number.POSITIVE_INFINITY) <= limit && t.recommendation !== "reconsider");
  const primary = short.filter((t) => t.taskId !== excludeId);
  const pool = primary.length ? primary : short;
  if (pool.length === 0) return null;
  return [...pool].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return (a.estimatedMinutes ?? 9999) - (b.estimatedMinutes ?? 9999);
  })[0];
}

function pickTimeSensitive(tasks: BriefTask[], excludeId: string | null): BriefTask | null {
  const withDeadline = tasks.filter((t) => t.deadline !== null && t.recommendation !== "reconsider");
  if (withDeadline.length === 0) return null;
  const sorted = [...withDeadline].sort((a, b) => (a.deadline as Date).getTime() - (b.deadline as Date).getTime());
  const notTop = sorted.find((t) => t.taskId !== excludeId);
  return notTop ?? sorted[0];
}

function rescueSteps(plan: PlanMapEntry | undefined, task: BriefTask, windowMinutes: number): PlanStep[] {
  if (plan && plan.steps.length > 0) {
    const out: PlanStep[] = [];
    let used = 0;
    for (const step of plan.steps) {
      if (used >= windowMinutes) break;
      const minutes = Math.max(1, Math.min(step.minutes || 1, windowMinutes - used));
      out.push({ title: step.title, detail: step.detail, minutes, done: false });
      used += minutes;
    }
    if (out.length > 0) return out;
  }
  return tenMinuteSteps({
    title: task.title,
    category: task.category,
    estimatedMinutes: null
  }).slice(0, 4);
}

export function buildLocalNarrative(params: {
  name: string;
  greeting: string;
  budget: { availableMinutes: number; energy: string };
  highestValue: BriefTask | null;
  quickWin: BriefTask | null;
  timeSensitive: BriefTask | null;
  reconsider: BriefTask[];
  tenMinuteRescue: TenMinuteRescue | null;
  laterTax: DailyBrief["laterTax"];
  counts: DailyBrief["counts"];
  currency: string;
  mode: "standard" | "ten_minute";
}): string {
  const { name, greeting, budget, highestValue, quickWin, timeSensitive, reconsider, tenMinuteRescue, laterTax, counts, currency, mode } = params;
  const sentences: string[] = [];
  sentences.push(`${greeting}, ${name}. You have ${budget.availableMinutes} focused minutes today and your energy is ${budget.energy}.`);

  if (counts.open === 0) {
    sentences.push("There are no open tasks. Capture anything on your mind or enjoy the clear space.");
    return sentences.join(" ");
  }

  if (mode === "ten_minute") {
    if (tenMinuteRescue) {
      sentences.push(
        `For a ten minute rescue, start with "${tenMinuteRescue.title}" (priority ${tenMinuteRescue.score} of 100). First action: ${tenMinuteRescue.firstAction}`
      );
    }
  } else if (highestValue) {
    sentences.push(
      `Your highest value next task is "${highestValue.title}" with a priority score of ${highestValue.score} of 100. ${highestValue.reason} First action: ${highestValue.firstAction}`
    );
  }

  if (quickWin) {
    sentences.push(
      `A quick win is "${quickWin.title}"${quickWin.estimatedMinutes !== null ? `, estimated at ${quickWin.estimatedMinutes} minutes` : ""}.`
    );
  }
  if (timeSensitive) {
    sentences.push(
      `The most time sensitive item is "${timeSensitive.title}". ${timeSensitive.delayConsequence.text}`
    );
  } else if (highestValue && highestValue.deadline) {
    sentences.push(`The top task is time bound. ${highestValue.delayConsequence.text}`);
  }

  if (laterTax.totalMinor > 0) {
    sentences.push(
      `If nothing changes, waiting seven days is estimated to add ${formatMoney(laterTax.totalMinor, currency)} of expected exposure across ${laterTax.tasksAffected} task${laterTax.tasksAffected === 1 ? "" : "s"}, about ${formatMoney(laterTax.perDayMinor, currency)} per day.`
    );
  } else {
    sentences.push("No financial delay cost is currently estimated for the next seven days, based on the assumptions you entered.");
  }

  if (counts.overdue > 0) {
    sentences.push(`${counts.overdue} task${counts.overdue === 1 ? " is" : "s are"} past the deadline.`);
  }
  if (reconsider.length > 0) {
    sentences.push(
      `Consider writing off or re-scoping: ${reconsider.map((t) => `"${t.title}"`).join(", ")}. Keeping an unwanted task open is not free.`
    );
  }
  if (tenMinuteRescue && mode !== "ten_minute" && (!highestValue || tenMinuteRescue.taskId !== highestValue.taskId)) {
    sentences.push(`If you only have ten minutes, make progress on "${tenMinuteRescue.title}".`);
  }
  sentences.push("Start with the first action, not the whole task. You can stop after one step.");
  return sentences.join(" ");
}

function greetingFor(now: Date): string {
  const hour = now.getUTCHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

export async function generateDailyBrief(
  userId: string,
  input: DailyBriefRequest = { mode: "standard", includeNarration: true },
  now: Date = new Date()
): Promise<DailyBrief> {
  const settings = await getSettings(userId);
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { name: true } });
  const currency = settings.currency;

  const availableMinutes = input.availableMinutes ?? settings.availableMinutesPerDay;
  const energy: EnergyLevel = (input.energy ?? settings.energyPreference) as EnergyLevel;
  const mode = input.mode ?? "standard";
  const includeNarration = input.includeNarration ?? true;

  const budgetDate = input.date ? (parseDateOnly(input.date) ?? startOfUtcDay(now)) : startOfUtcDay(now);
  const key = input.date ?? toDayKey(budgetDate);

  const { ranked, rowsById } = await getRankedTasksWithRecords(userId, now);
  const planRows = await prisma.actionPlan.findMany({
    where: { userId, isCurrent: true },
    orderBy: { version: "desc" }
  });
  const plans = new Map<string, PlanMapEntry>();
  for (const plan of planRows) {
    if (plans.has(plan.taskId)) continue;
    let steps: PlanStep[] = [];
    try {
      const parsed: unknown = JSON.parse(plan.steps);
      if (Array.isArray(parsed)) steps = parsed as PlanStep[];
    } catch {
      steps = [];
    }
    plans.set(plan.taskId, { firstAction: plan.firstAction, steps });
  }

  const tasks: BriefTask[] = [];
  for (const item of ranked) {
    const row = rowsById.get(item.taskId);
    if (!row) continue;
    tasks.push(toBriefTask(item, row, plans, now));
  }

  const highestValue = tasks[0] ?? null;
  const quickWin = pickQuickWin(tasks, availableMinutes, highestValue?.taskId ?? null);
  const timeSensitive = pickTimeSensitive(tasks, highestValue?.taskId ?? null);
  const reconsider = tasks.filter((t) => t.recommendation === "reconsider").slice(0, 3);

  // 10-minute rescue: prefer a task that can be finished inside the window, else best value density.
  const windowMinutes = Math.max(5, Math.min(10, availableMinutes));
  const rescuable = tasks.filter((t) => t.recommendation !== "reconsider" && t.status !== "blocked" && t.status !== "waiting");
  let rescueBase: BriefTask | null = null;
  let bestRescueScore = -1;
  for (const task of rescuable) {
    const minutes = task.estimatedMinutes && task.estimatedMinutes > 0 ? task.estimatedMinutes : windowMinutes;
    const fits = minutes <= windowMinutes;
    const density = (task.score + (fits ? 20 : 0)) / Math.max(1, Math.min(minutes, windowMinutes * 4));
    if (density > bestRescueScore) {
      bestRescueScore = density;
      rescueBase = task;
    }
  }
  if (!rescueBase && rescuable.length > 0) rescueBase = rescuable[0];
  const tenMinuteRescue: TenMinuteRescue | null = rescueBase
    ? {
        ...rescueBase,
        windowMinutes,
        steps: rescueSteps(plans.get(rescueBase.taskId), rescueBase, windowMinutes)
      }
    : null;

  const budgetRecord = await prisma.dailyBudget.upsert({
    where: { userId_dayKey: { userId, dayKey: key } },
    create: { userId, dayKey: key, date: budgetDate, availableMinutes, energyLevel: energy },
    update: { availableMinutes, energyLevel: energy, date: budgetDate }
  });

  const ledger = await getLedger(userId, now);

  const delivered = await deliverDueReminders(userId, now);
  const upcoming = await prisma.reminder.findMany({
    where: {
      userId,
      status: "scheduled",
      remindAt: { gt: now, lte: new Date(now.getTime() + DAY_MS) }
    },
    orderBy: { remindAt: "asc" },
    take: 10
  });
  const reminders: BriefReminder[] = [
    ...delivered.map((r) => ({ id: r.id, message: r.message, remindAt: r.remindAt, taskId: r.taskId, state: "due_now" as const })),
    ...upcoming.map((r) => ({ id: r.id, message: r.message, remindAt: r.remindAt, taskId: r.taskId, state: "upcoming" as const }))
  ];

  const dueWithin3Days = ledger.lines.filter(
    (line) => line.deadline !== null && line.deadline.getTime() - now.getTime() <= 3 * DAY_MS
  ).length;

  const counts = {
    open: ledger.counts.open,
    atRisk: ledger.counts.atRisk,
    overdue: ledger.counts.overdue,
    dueWithin3Days,
    reconsider: reconsider.length
  };

  const laterTaxSummary = {
    horizonDays: ledger.laterTax.horizonDays,
    totalMinor: ledger.laterTax.totalMinor,
    perDayMinor: ledger.laterTax.perDayMinor,
    upsideLostMinor: ledger.laterTax.upsideLostMinor,
    extraEffortMinutes: ledger.laterTax.extraEffortMinutes,
    tasksAffected: ledger.laterTax.tasksAffected
  };

  const narrative = buildLocalNarrative({
    name: user?.name ?? "there",
    greeting: greetingFor(now),
    budget: { availableMinutes, energy },
    highestValue,
    quickWin,
    timeSensitive,
    reconsider,
    tenMinuteRescue,
    laterTax: laterTaxSummary,
    counts,
    currency,
    mode
  });

  let narration: DailyBrief["narration"] = { text: narrative, source: "local", model: null };
  const notes: string[] = [];
  if (includeNarration) {
    if (isServiceAvailable("llm")) {
      const facts = {
        mode,
        greeting: greetingFor(now),
        userName: user?.name ?? "there",
        budget: { availableMinutes, energy },
        counts,
        highestValue: highestValue
          ? { title: highestValue.title, score: highestValue.score, reason: highestValue.reason, firstAction: highestValue.firstAction, estimatedMinutes: highestValue.estimatedMinutes, delayConsequence: highestValue.delayConsequence.text }
          : null,
        quickWin: quickWin ? { title: quickWin.title, score: quickWin.score, estimatedMinutes: quickWin.estimatedMinutes, firstAction: quickWin.firstAction } : null,
        timeSensitive: timeSensitive ? { title: timeSensitive.title, deadline: timeSensitive.deadline ? timeSensitive.deadline.toISOString() : null, delayConsequence: timeSensitive.delayConsequence.text } : null,
        reconsider: reconsider.map((t) => ({ title: t.title, reason: t.reason })),
        tenMinuteRescue: tenMinuteRescue
          ? { title: tenMinuteRescue.title, windowMinutes: tenMinuteRescue.windowMinutes, firstAction: tenMinuteRescue.firstAction, steps: tenMinuteRescue.steps.map((s) => ({ title: s.title, minutes: s.minutes })) }
          : null,
        laterTax: {
          horizonDays: laterTaxSummary.horizonDays,
          total: formatMoney(laterTaxSummary.totalMinor, currency),
          perDay: formatMoney(laterTaxSummary.perDayMinor, currency),
          tasksAffected: laterTaxSummary.tasksAffected
        },
        deterministicNarrative: narrative
      };
      try {
        const result = await llmNarrateBrief(facts);
        narration = { text: result.data.narration.trim(), source: "sarvam", model: result.model };
        await prisma.aIAnalysis.create({
          data: {
            userId,
            taskId: null,
            kind: "brief_narration",
            model: result.model,
            inputHash: key,
            inputExcerpt: facts.deterministicNarrative.slice(0, 900),
            outputJson: JSON.stringify({ narration: narration.text }),
            status: "ok",
            tokensIn: result.tokensIn ?? null,
            tokensOut: result.tokensOut ?? null
          }
        });
      } catch (error) {
        notes.push(
          `Sarvam narration failed (${error instanceof Error ? error.message : String(error)}). Showing the local narration instead.`
        );
        await prisma.aIAnalysis.create({
          data: {
            userId,
            taskId: null,
            kind: "brief_narration",
            model: currentLlmModel(),
            inputHash: key,
            inputExcerpt: key,
            status: "error",
            error: error instanceof Error ? error.message : String(error)
          }
        });
      }
    } else {
      notes.push("Sarvam LLM is not configured or is disabled; the brief narration is generated locally.");
    }
  }

  return {
    mode,
    dayKey: key,
    date: budgetDate.toISOString().slice(0, 10),
    generatedAt: now.toISOString(),
    currency,
    budget: {
      availableMinutes,
      energy,
      recordId: budgetRecord.id,
      topPickMinutes: highestValue ? highestValue.estimatedMinutes : null,
      topPickFitsBudget: highestValue?.estimatedMinutes !== null && highestValue?.estimatedMinutes !== undefined ? highestValue.estimatedMinutes <= availableMinutes : false
    },
    counts,
    highestValue,
    quickWin,
    timeSensitive,
    reconsider,
    tenMinuteRescue,
    topTasks: tasks.slice(0, 5),
    laterTax: laterTaxSummary,
    exposure: {
      confirmedRiskMinor: ledger.exposure.confirmedRiskMinor,
      probabilityWeightedRiskMinor: ledger.exposure.probabilityWeightedRiskMinor,
      totalExpectedRiskMinor: ledger.exposure.totalExpectedRiskMinor
    },
    actuals: {
      moneyMinor: ledger.actuals.moneyMinor,
      timeSavedMinutes: ledger.actuals.timeSavedMinutes,
      completionCount: ledger.actuals.completionCount,
      partialCount: ledger.actuals.partialCount
    },
    reminders,
    narrative,
    narration,
    notes,
    budgetRecord
  };
}

/** Small helper for the UI: the first action for a task using its saved plan or the local planner. */
export function firstActionPreview(row: { title: string; description?: string; category?: string; estimatedMinutes?: number | null }): string {
  return localActionPlan({ title: row.title, description: row.description, category: row.category, estimatedMinutes: row.estimatedMinutes }).firstAction;
}
