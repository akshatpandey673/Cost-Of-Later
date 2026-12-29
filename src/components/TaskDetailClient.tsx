"use client";

import { useRouter } from "next/navigation";
import Link from "next/link";
import { useState } from "react";
import { apiFetch, errorMessage } from "@/lib/client/api";
import { formatMoney } from "@/lib/money";
import { DeadlineText, categoryLabel, statusClass, statusLabel } from "@/components/labels";
import { Scribble, Sparkle, Star } from "@/components/doodles";
import type { TaskDetailResult } from "@/lib/tasks/service";
import type { RankedTask } from "@/lib/ranking";

export function TaskDetailClient({ task, ranked }: { task: TaskDetailResult; ranked: RankedTask | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const currency = task.valuationInput.currency;
  const snapshot = task.derived.snapshotNow;
  const canReopen = task.status === "completed" || task.status === "abandoned";
  const canComplete = !canReopen;

  async function complete() {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/tasks/${task.id}/complete`, { method: "POST", body: JSON.stringify({ outcome: "completed" }) });
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function reopen() {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/tasks/${task.id}/reopen`, { method: "POST" });
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-7 pb-4">
      <Link href="/tasks" className="btn-ghost">
        ← all tasks
      </Link>

      <section className="card relative">
        <span className="tape -top-3 left-10 -rotate-2" aria-hidden="true" />
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <h1 className="font-display text-2xl uppercase leading-[1.08] tracking-tight sm:text-3xl">
              <span className="relative inline-block">
                {task.title}
                <Scribble className="absolute -bottom-1.5 left-0 h-2.5 w-full text-lemon" />
              </span>
            </h1>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <span className={`badge ${statusClass(task.status)}`}>{statusLabel(task.status)}</span>
              <span className="badge bg-grape">{categoryLabel(task.category)}</span>
              <DeadlineText value={task.deadline} />
              {task.estimatedMinutes !== null && <span className="badge bg-white">{task.estimatedMinutes} min</span>}
            </div>
          </div>

          {ranked && (
            <div className="flex -rotate-3 flex-col items-center border-[3px] border-ink bg-lemon px-4 py-2 text-center shadow-brutal-sm">
              <span className="font-mono text-[10px] font-bold uppercase tracking-wider">score</span>
              <span className="font-display text-2xl leading-none">{ranked.score.toFixed(1)}</span>
            </div>
          )}
        </div>

        {task.description && (
          <>
            <div className="my-4 border-t-2 border-dashed border-ink/30" />
            <p className="whitespace-pre-wrap text-sm font-medium leading-relaxed text-ink/75">{task.description}</p>
          </>
        )}

        <div className="mt-5 flex flex-wrap items-center gap-3 border-t-2 border-dashed border-ink pt-5">
          {canComplete && (
            <button type="button" className="btn bg-lime" onClick={() => void complete()} disabled={busy}>
              {busy ? "Saving…" : "Mark done"}
            </button>
          )}
          {canReopen && (
            <button type="button" className="btn-secondary" onClick={() => void reopen()} disabled={busy}>
              {busy ? "Saving…" : "Reopen"}
            </button>
          )}
          {canComplete && <span className="font-hand text-lg text-ink/50">done feels better than delayed</span>}
        </div>

        {error && (
          <p role="alert" className="mt-4 border-2 border-ink bg-coral px-3 py-2 text-sm font-bold shadow-brutal-sm">
            {error}
          </p>
        )}
      </section>

      <section className="grid gap-4 sm:grid-cols-3" aria-label="Numbers">
        <div className="border-[3px] border-ink bg-coral p-4 shadow-brutal">
          <div className="flex items-start justify-between gap-2">
            <p className="font-mono text-[10px] font-bold uppercase tracking-wider text-ink/75">Risk if ignored</p>
            <Star className="h-5 w-5 -rotate-12" />
          </div>
          <p className="mt-2 font-display text-2xl leading-none">{formatMoney(snapshot.expectedRiskMinor, currency)}</p>
        </div>
        <div className="border-[3px] border-ink bg-sky p-4 shadow-brutal sm:translate-y-1">
          <div className="flex items-start justify-between gap-2">
            <p className="font-mono text-[10px] font-bold uppercase tracking-wider text-ink/75">Expected net value</p>
            <Sparkle className="h-5 w-5 rotate-12" />
          </div>
          <p className="mt-2 font-display text-2xl leading-none">{formatMoney(snapshot.netExpectedValueMinor, currency)}</p>
        </div>
        <div className="border-[3px] border-ink bg-lemon p-4 shadow-brutal">
          <div className="flex items-start justify-between gap-2">
            <p className="font-mono text-[10px] font-bold uppercase tracking-wider text-ink/75">Late fee</p>
            <Star className="h-5 w-5 rotate-12" />
          </div>
          <p className="mt-2 font-display text-2xl leading-none">{formatMoney(task.valuationInput.confirmedPenaltyMinor, currency)}</p>
        </div>
      </section>

      <p className="-rotate-1 font-hand text-xl text-ink/60">small steps beat big plans. just start.</p>
    </div>
  );
}
