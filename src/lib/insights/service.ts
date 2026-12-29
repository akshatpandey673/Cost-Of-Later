import { prisma } from "@/lib/db";
import { DAY_MS, ageInDays, dayKey, startOfIsoWeek } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { parseStringArray } from "@/lib/json";
import { getLedger } from "@/lib/economics/ledger";
import { buildRankableInput, loadRankableRows } from "@/lib/priority";
import { getRankedTasksWithRecords } from "@/lib/priority";
import { tenMinuteSteps } from "@/lib/execution/localPlan";
import { getSettings } from "@/lib/settings";

export interface InsightsReport {
  generatedAt: string;
  currency: string;
  laterTax: {
    horizonDays: number;
    totalMinor: number;
    totalFormatted: string;
    perDayMinor: number;
    upsideLostMinor: number;
    penaltyCrossingMinor: number;
    extraEffortMinutes: number;
    tasksAffected: number;
    note: string;
  };
  currentExposure: {
    confirmedRiskMinor: number;
    probabilityWeightedRiskMinor: number;
    totalExpectedRiskMinor: number;
    totalFormatted: string;
    note: string;
  };
  completionDividend: {
    periodDays: number;
    moneyMinor: number;
    moneyFormatted: string;
    timeSavedMinutes: number;
    opportunitiesUnlocked: number;
    reusableAssets: number;
    mentalLoadReduced: number;
    completionCount: number;
    partialCount: number;
    note: string;
  };
  frequentlyPostponed: {
    taskId: string;
    title: string;
    postponeCount: number;
    lastPostponedAt: Date | null;
    deadline: Date | null;
    laterTaxMinor: number;
    status: string;
  }[];
  estimateAccuracy: {
    sampleCount: number;
    averageEstimatedMinutes: number;
    averageActualMinutes: number;
    meanSignedErrorMinutes: number;
    meanAbsoluteErrorMinutes: number;
    ratio: number | null;
    byCategory: { category: string; sampleCount: number; averageEstimatedMinutes: number; averageActualMinutes: number; ratio: number | null }[];
    note: string;
  };
  outcomeCalibration: {
    completedCount: number;
    partialCount: number;
    abandonedCount: number;
    expectedUpsideMinor: number;
    verifiedValueMinor: number;
    expectedRiskMinor: number;
    confirmedPenaltyMinor: number;
    calibrationRatio: number | null;
    note: string;
  };
  commonBlockers: {
    blocker: string;
    count: number;
    taskIds: string[];
    titles: string[];
  }[];
  completionTrends: {
    weeks: { weekStart: string; completed: number; partial: number; abandoned: number; verifiedValueMinor: number }[];
    totalCompleted: number;
    totalPartial: number;
    totalAbandoned: number;
    note: string;
  };
  delayedPatterns: {
    byCategory: {
      category: string;
      openCount: number;
      atRiskCount: number;
      laterTaxMinor: number;
      expectedRiskMinor: number;
      postponeTotal: number;
    }[];
    note: string;
  };
  leverage: {
    tasks: { taskId: string; title: string; dependentsCount: number; dependentsUnlockValueMinor: number; dependentsUnlockValueFormatted: string; openDependents: string[] }[];
    totalOpenDependents: number;
    note: string;
  };
  tenMinuteActions: {
    taskId: string;
    title: string;
    score: number;
    reason: string;
    minutes: number;
    steps: { title: string; detail: string; minutes: number }[];
  }[];
  realityCheck: {
    abandonedWithEffortCount: number;
    writtenOffEffortMinutes: number;
    flags: string[];
    note: string;
  };
  writeOffCandidates: {
    taskId: string;
    title: string;
    why: string;
    abandonVsNowMinor: number;
    abandonVsNowFormatted: string;
    expectedNetValueMinor: number;
    expectedNetValueFormatted: string;
    postponeCount: number;
    recommendation: string | null;
  }[];
  antiDrift: {
    taskId: string;
    title: string;
    status: string;
    daysSinceActivity: number;
    postponeCount: number;
    note: string;
  }[];
  notes: string[];
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export async function getInsights(userId: string, now: Date = new Date()): Promise<InsightsReport> {
  const settings = await getSettings(userId);
  const currency = settings.currency;
  const ledger = await getLedger(userId, now, { actualsSinceDays: 30 });
  const notes: string[] = [];

  const records = await prisma.completionRecord.findMany({
    where: { userId, isVoided: false },
    orderBy: { occurredAt: "desc" },
    take: 2000,
    include: { task: { select: { title: true, category: true } } }
  });

  const valueRecords = records.filter((r) => r.outcome === "completed" || r.outcome === "partially_completed");
  const abandonedRecords = records.filter((r) => r.outcome === "abandoned");

  /* ----------------------------- Estimate accuracy ----------------------- */
  const withEstimate = valueRecords.filter((r) => r.actualMinutes !== null && r.estimatedMinutesSnapshot !== null);
  const estimateDiffs = withEstimate.map((r) => (r.actualMinutes as number) - (r.estimatedMinutesSnapshot as number));
  const avgEstimate = withEstimate.length
    ? withEstimate.reduce((sum, r) => sum + (r.estimatedMinutesSnapshot as number), 0) / withEstimate.length
    : 0;
  const avgActual = withEstimate.length
    ? withEstimate.reduce((sum, r) => sum + (r.actualMinutes as number), 0) / withEstimate.length
    : 0;
  const meanSigned = estimateDiffs.length ? estimateDiffs.reduce((a, b) => a + b, 0) / estimateDiffs.length : 0;
  const meanAbs = estimateDiffs.length ? estimateDiffs.reduce((a, b) => a + Math.abs(b), 0) / estimateDiffs.length : 0;

  const categoryAcc = new Map<string, { est: number; act: number; n: number }>();
  for (const r of withEstimate) {
    const key = r.task.category;
    const entry = categoryAcc.get(key) ?? { est: 0, act: 0, n: 0 };
    entry.est += r.estimatedMinutesSnapshot as number;
    entry.act += r.actualMinutes as number;
    entry.n += 1;
    categoryAcc.set(key, entry);
  }
  const byCategory = Array.from(categoryAcc.entries())
    .map(([category, v]) => ({
      category,
      sampleCount: v.n,
      averageEstimatedMinutes: Math.round(v.est / v.n),
      averageActualMinutes: Math.round(v.act / v.n),
      ratio: v.est > 0 ? round1((v.act / v.est) * 100) / 100 : null
    }))
    .sort((a, b) => b.sampleCount - a.sampleCount);

  const estimateAccuracyNote =
    withEstimate.length === 0
      ? "No completed tasks with both an estimate and actual minutes yet. Record actual effort when completing tasks to calibrate estimates."
      : meanSigned > 0
        ? `Completed tasks took on average ${Math.round(meanAbs)} more minutes than estimated (actual ÷ estimate = ${avgEstimate > 0 ? (avgActual / avgEstimate).toFixed(2) : "n/a"}). Plan for that buffer, or split big tasks.`
        : `Completed tasks took on average ${Math.round(meanAbs)} minutes different from the estimate, usually finishing slightly faster than expected.`;

  /* ----------------------------- Outcome calibration --------------------- */
  const expectedUpsideMinor = valueRecords.reduce((sum, r) => sum + (r.expectedUpsideSnapshotMinor ?? 0), 0);
  const expectedRiskMinor = valueRecords.reduce((sum, r) => sum + (r.expectedRiskSnapshotMinor ?? 0), 0);
  const confirmedPenaltyMinor = valueRecords.reduce((sum, r) => sum + (r.confirmedPenaltySnapshotMinor ?? 0), 0);
  const verifiedValueFromRecords = valueRecords.reduce((sum, r) => sum + r.verifiedValueMinor, 0);
  const calibrationRatio = expectedUpsideMinor > 0 ? Math.round((verifiedValueFromRecords / expectedUpsideMinor) * 100) / 100 : null;
  const outcomeCalibrationNote =
    valueRecords.length === 0
      ? "No completions recorded yet. Complete a task and record the verified outcome to see whether your expected value holds up."
      : calibrationRatio !== null
        ? calibrationRatio < 0.5
          ? `Recorded verified value is ${Math.round((calibrationRatio ?? 0) * 100)}% of the expected upside you set for completed tasks. Check whether your benefit estimates are optimistic, or whether some value is not being recorded as verified.`
          : `Recorded verified value is ${Math.round((calibrationRatio ?? 0) * 100)}% of the expected upside set for completed tasks.`
        : "Completed tasks had no expected upside snapshot to compare against.";

  /* ----------------------------- Completion trends ----------------------- */
  const weeks: InsightsReport["completionTrends"]["weeks"] = [];
  const currentWeekStart = startOfIsoWeek(now);
  for (let i = 7; i >= 0; i -= 1) {
    const start = new Date(currentWeekStart.getTime() - i * 7 * DAY_MS);
    const end = new Date(start.getTime() + 7 * DAY_MS);
    const inWeek = records.filter((r) => r.occurredAt.getTime() >= start.getTime() && r.occurredAt.getTime() < end.getTime());
    weeks.push({
      weekStart: dayKey(start),
      completed: inWeek.filter((r) => r.outcome === "completed").length,
      partial: inWeek.filter((r) => r.outcome === "partially_completed").length,
      abandoned: inWeek.filter((r) => r.outcome === "abandoned").length,
      verifiedValueMinor: inWeek
        .filter((r) => r.outcome === "completed" || r.outcome === "partially_completed")
        .reduce((sum, r) => sum + r.verifiedValueMinor, 0)
    });
  }

  /* ----------------------------- Frequently postponed -------------------- */
  const lineByTask = new Map(ledger.lines.map((line) => [line.taskId, line]));
  const postponedRaw = await prisma.task.findMany({
    where: { userId, status: { in: ["open", "in_progress", "blocked", "waiting"] }, postponeCount: { gt: 0 } },
    orderBy: [{ postponeCount: "desc" }, { lastPostponedAt: "desc" }],
    take: 10,
    select: { id: true, title: true, postponeCount: true, lastPostponedAt: true, deadline: true, status: true }
  });
  const frequentlyPostponed = postponedRaw.map((task) => ({
    taskId: task.id,
    title: task.title,
    postponeCount: task.postponeCount,
    lastPostponedAt: task.lastPostponedAt,
    deadline: task.deadline,
    laterTaxMinor: lineByTask.get(task.id)?.laterTaxMinor ?? 0,
    status: task.status
  }));

  /* ----------------------------- Common blockers ------------------------- */
  const openTasks = await prisma.task.findMany({
    where: { userId, status: { in: ["open", "in_progress", "blocked", "waiting"] } },
    select: { id: true, title: true, blockers: true, category: true, postponeCount: true, lastActivityAt: true, status: true }
  });
  const blockerMap = new Map<string, { count: number; taskIds: string[]; titles: string[] }>();
  for (const task of openTasks) {
    for (const raw of parseStringArray(task.blockers)) {
      const blocker = raw.trim();
      if (!blocker) continue;
      const key = blocker.toLowerCase();
      const entry = blockerMap.get(key) ?? { count: 0, taskIds: [], titles: [] };
      entry.count += 1;
      entry.taskIds.push(task.id);
      entry.titles.push(task.title);
      blockerMap.set(key, entry);
    }
  }
  const commonBlockers = Array.from(blockerMap.entries())
    .map(([key, v]) => ({ blocker: key, count: v.count, taskIds: v.taskIds, titles: v.titles }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);

  /* ----------------------------- Delayed patterns ------------------------ */
  const categoryMap = new Map<
    string,
    { openCount: number; atRiskCount: number; laterTaxMinor: number; expectedRiskMinor: number; postponeTotal: number }
  >();
  for (const line of ledger.lines) {
    const entry = categoryMap.get(line.category) ?? {
      openCount: 0,
      atRiskCount: 0,
      laterTaxMinor: 0,
      expectedRiskMinor: 0,
      postponeTotal: 0
    };
    entry.openCount += 1;
    if (line.economicState === "at_risk") entry.atRiskCount += 1;
    entry.laterTaxMinor += line.laterTaxMinor;
    entry.expectedRiskMinor += line.expectedRiskMinor;
    categoryMap.set(line.category, entry);
  }
  for (const task of openTasks) {
    const entry = categoryMap.get(task.category);
    if (entry) entry.postponeTotal += task.postponeCount;
  }
  const delayedByCategory = Array.from(categoryMap.entries())
    .map(([category, v]) => ({ category, ...v }))
    .sort((a, b) => b.laterTaxMinor - a.laterTaxMinor || b.expectedRiskMinor - a.expectedRiskMinor);

  /* ----------------------------- Leverage -------------------------------- */
  const { rows } = await loadRankableRows(userId);
  const openStatuses = new Set(["open", "in_progress", "blocked", "waiting"]);
  const leverageTasks: InsightsReport["leverage"]["tasks"] = [];
  let totalOpenDependents = 0;
  for (const row of rows) {
    if (!openStatuses.has(row.status)) continue;
    const openDeps = row.dependents.filter((d) => openStatuses.has(d.task.status));
    if (openDeps.length === 0) continue;
    const input = buildRankableInput(row);
    totalOpenDependents += openDeps.length;
    leverageTasks.push({
      taskId: row.id,
      title: row.title,
      dependentsCount: openDeps.length,
      dependentsUnlockValueMinor: input.dependentsUnlockValueMinor ?? 0,
      dependentsUnlockValueFormatted: formatMoney(input.dependentsUnlockValueMinor ?? 0, currency),
      openDependents: openDeps.map((d) => d.task.id)
    });
  }
  // Titles require a lookup for dependent task ids.
  const dependentIds = Array.from(new Set(leverageTasks.flatMap((t) => t.openDependents)));
  const dependentTitles = dependentIds.length
    ? await prisma.task.findMany({ where: { userId, id: { in: dependentIds } }, select: { id: true, title: true } })
    : [];
  const titleById = new Map(dependentTitles.map((t) => [t.id, t.title]));
  leverageTasks.sort((a, b) => b.dependentsUnlockValueMinor - a.dependentsUnlockValueMinor || b.dependentsCount - a.dependentsCount);
  const leverage = {
    tasks: leverageTasks.slice(0, 10).map((t) => ({ ...t, openDependents: t.openDependents.map((id) => titleById.get(id) ?? id) })),
    totalOpenDependents,
    note:
      leverageTasks.length === 0
        ? "No open task currently unlocks another open task. Add dependencies on a task page when one task must finish before another."
        : "Completing these tasks unblocks other open tasks. The displayed value is the expected upside of the tasks they unlock, based on those tasks' own valuations."
  };

  /* ----------------------------- 10-minute actions ----------------------- */
  const { ranked } = await getRankedTasksWithRecords(userId, now);
  const candidates = ranked.filter((r) => r.status !== "blocked" && r.status !== "waiting" && r.recommendation !== "reconsider");
  const tenMinuteActions = candidates.slice(0, 3).map((task) => {
    const steps = tenMinuteSteps({ title: task.title, category: task.category, estimatedMinutes: null });
    return {
      taskId: task.taskId,
      title: task.title,
      score: task.score,
      reason: task.reason,
      minutes: steps.reduce((sum, s) => sum + s.minutes, 0),
      steps
    };
  });

  /* ----------------------------- Reality check --------------------------- */
  const abandonedWithEffort = abandonedRecords.filter((r) => (r.actualMinutes ?? 0) > 0);
  const writtenOffEffortMinutes = abandonedWithEffort.reduce((sum, r) => sum + (r.actualMinutes ?? 0), 0);
  const flags: string[] = [];
  if (writtenOffEffortMinutes > 0) {
    flags.push(`${abandonedWithEffort.length} written-off task(s) consumed ${writtenOffEffortMinutes} minutes first. That time is spent; the only decision now is whether continuing is worth the remaining effort.`);
  }
  if (withEstimate.length >= 3 && avgEstimate > 0 && avgActual / avgEstimate > 1.5) {
    flags.push(`Your actual effort averages ${(avgActual / avgEstimate).toFixed(1)}× your estimate. Add a buffer before promising deadlines.`);
  }
  if (withEstimate.length >= 3 && avgEstimate > 0 && avgActual / avgEstimate < 0.6) {
    flags.push("You tend to finish faster than estimated. You can safely schedule more in the time you have.");
  }
  if (calibrationRatio !== null && calibrationRatio < 0.4 && valueRecords.length >= 3) {
    flags.push("Your recorded verified outcomes are much lower than the expected upside you assigned. Re-check benefit estimates when valuing new tasks.");
  }
  if (ledger.laterTax.totalMinor === 0 && ledger.counts.open > 3) {
    flags.push("Most open tasks have no delay cost or decay entered. If waiting really is free, that is fine; if not, add the real consequence so priority reflects it.");
  }

  /* ----------------------------- Write-off candidates -------------------- */
  const writeOffCandidates = ledger.lines
    .filter((line) => line.abandonVsNowMinor > 0 || (line.expectedNetValueMinor < 0 && line.valuation.potentialBenefitMinor === 0))
    .sort((a, b) => b.abandonVsNowMinor - a.abandonVsNowMinor || a.expectedNetValueMinor - b.expectedNetValueMinor)
    .slice(0, 10)
    .map((line) => {
      const task = openTasks.find((t) => t.id === line.taskId);
      const why =
        line.abandonVsNowMinor > 0
          ? `Abandoning is estimated to leave you ${formatMoney(line.abandonVsNowMinor, currency)} better off than completing now, after accounting for remaining effort and exposure.`
          : "Expected net value is negative and no future benefit has been entered.";
      return {
        taskId: line.taskId,
        title: line.title,
        why,
        abandonVsNowMinor: line.abandonVsNowMinor,
        abandonVsNowFormatted: formatMoney(line.abandonVsNowMinor, currency),
        expectedNetValueMinor: line.expectedNetValueMinor,
        expectedNetValueFormatted: formatMoney(line.expectedNetValueMinor, currency),
        postponeCount: task?.postponeCount ?? 0,
        recommendation: line.recommendation
      };
    });

  /* ----------------------------- Anti-drift ------------------------------ */
  const antiDrift = openTasks
    .map((task) => {
      const days = Math.floor(ageInDays(task.lastActivityAt, now));
      return {
        taskId: task.id,
        title: task.title,
        status: task.status,
        daysSinceActivity: days,
        postponeCount: task.postponeCount,
        note:
          days >= 30
            ? `Untouched for ${days} days. Decide: schedule a small step, or write it off so it stops occupying attention.`
            : days >= 14
              ? `Untouched for ${days} days. If it still matters, give it a 10-minute next action; if not, write it off.`
              : ""
      };
    })
    .filter((item) => item.daysSinceActivity >= 14)
    .sort((a, b) => b.daysSinceActivity - a.daysSinceActivity)
    .slice(0, 10);

  return {
    generatedAt: now.toISOString(),
    currency,
    laterTax: {
      horizonDays: ledger.laterTax.horizonDays,
      totalMinor: ledger.laterTax.totalMinor,
      totalFormatted: formatMoney(ledger.laterTax.totalMinor, currency),
      perDayMinor: ledger.laterTax.perDayMinor,
      upsideLostMinor: ledger.laterTax.upsideLostMinor,
      penaltyCrossingMinor: ledger.laterTax.penaltyCrossingMinor,
      extraEffortMinutes: ledger.laterTax.extraEffortMinutes,
      tasksAffected: ledger.laterTax.tasksAffected,
      note: ledger.laterTax.note
    },
    currentExposure: {
      confirmedRiskMinor: ledger.exposure.confirmedRiskMinor,
      probabilityWeightedRiskMinor: ledger.exposure.probabilityWeightedRiskMinor,
      totalExpectedRiskMinor: ledger.exposure.totalExpectedRiskMinor,
      totalFormatted: formatMoney(ledger.exposure.totalExpectedRiskMinor, currency),
      note: ledger.exposure.note
    },
    completionDividend: {
      periodDays: ledger.actuals.sinceDays,
      moneyMinor: ledger.actuals.moneyMinor,
      moneyFormatted: formatMoney(ledger.actuals.moneyMinor, currency),
      timeSavedMinutes: ledger.actuals.timeSavedMinutes,
      opportunitiesUnlocked: ledger.actuals.opportunitiesUnlocked,
      reusableAssets: ledger.actuals.reusableAssets,
      mentalLoadReduced: ledger.actuals.mentalLoadReduced,
      completionCount: ledger.actuals.completionCount,
      partialCount: ledger.actuals.partialCount,
      note: "Verified actuals come only from completion records you confirmed and that have not been voided by a reopen."
    },
    frequentlyPostponed,
    estimateAccuracy: {
      sampleCount: withEstimate.length,
      averageEstimatedMinutes: Math.round(avgEstimate),
      averageActualMinutes: Math.round(avgActual),
      meanSignedErrorMinutes: Math.round(meanSigned),
      meanAbsoluteErrorMinutes: Math.round(meanAbs),
      ratio: avgEstimate > 0 ? Math.round((avgActual / avgEstimate) * 100) / 100 : null,
      byCategory,
      note: estimateAccuracyNote
    },
    outcomeCalibration: {
      completedCount: valueRecords.filter((r) => r.outcome === "completed").length,
      partialCount: valueRecords.filter((r) => r.outcome === "partially_completed").length,
      abandonedCount: abandonedRecords.length,
      expectedUpsideMinor,
      verifiedValueMinor: verifiedValueFromRecords,
      expectedRiskMinor,
      confirmedPenaltyMinor,
      calibrationRatio,
      note: outcomeCalibrationNote
    },
    commonBlockers,
    completionTrends: {
      weeks,
      totalCompleted: valueRecords.filter((r) => r.outcome === "completed").length,
      totalPartial: valueRecords.filter((r) => r.outcome === "partially_completed").length,
      totalAbandoned: abandonedRecords.length,
      note: "Only non-voided completion records are counted. Reopening a task voids its earlier record but keeps it in history."
    },
    delayedPatterns: {
      byCategory: delayedByCategory,
      note: "Later Tax by category uses the delay assumptions in each task's current valuation. Categories with no delay assumptions show zero."
    },
    leverage,
    tenMinuteActions,
    realityCheck: {
      abandonedWithEffortCount: abandonedWithEffort.length,
      writtenOffEffortMinutes,
      flags,
      note: "Reality check compares what actually happened with what was estimated. It is informational, not a judgment."
    },
    writeOffCandidates,
    antiDrift,
    notes
  };
}
