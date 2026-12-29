"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { apiFetch, errorMessage } from "@/lib/client/api";
import { formatMoney } from "@/lib/money";
import { DeadlineText, ScoreBadge } from "@/components/labels";
import { DoodleArrow, Sparkle, Star } from "@/components/doodles";
import type { DailyBrief } from "@/lib/brief/service";

const RANK_COLORS = ["bg-lemon", "bg-sky", "bg-bubble", "bg-lime", "bg-tangerine"];

export function BriefClient() {
  const [brief, setBrief] = useState<DailyBrief | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const result = await apiFetch<{ brief: DailyBrief }>("/api/daily-brief", {
        method: "POST",
        body: JSON.stringify({ mode: "standard", includeNarration: true })
      });
      setBrief(result.brief);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function listen() {
    if (!brief) return;
    setSpeaking(true);
    setError(null);
    try {
      const result = await apiFetch<{ audios: string[]; mimeType: string }>("/api/speech", {
        method: "POST",
        body: JSON.stringify({ text: brief.narration.text.slice(0, 6000) })
      });
      const first = result.audios[0];
      if (first) setAudioUrl(`data:${result.mimeType};base64,${first}`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSpeaking(false);
    }
  }

  return (
    <div className="space-y-7 pb-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="page-title">Today&apos;s brief</h1>
          <p className="mt-2 -rotate-1 font-hand text-xl text-ink/60">short, honest, no fluff</p>
        </div>
        {brief && (
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-secondary" onClick={() => void load()} disabled={loading}>
              {loading ? "Refreshing…" : "Refresh"}
            </button>
            <button type="button" className="btn bg-bubble" onClick={() => void listen()} disabled={speaking}>
              {speaking ? "Preparing…" : "Listen"}
            </button>
          </div>
        )}
      </div>

      {error && (
        <p role="alert" className="border-2 border-ink bg-coral px-3 py-2 text-sm font-bold shadow-brutal-sm">
          {error}
        </p>
      )}

      {loading && !brief && (
        <div className="card flex items-center gap-3">
          <Sparkle className="h-7 w-7 animate-pulse text-bubble" />
          <p className="font-hand text-2xl">Sharpening the pencil…</p>
        </div>
      )}

      {brief && (
        <>
          <section className="card note-paper relative">
            <span className="tape -top-3 left-1/2 -translate-x-1/2 -rotate-2" aria-hidden="true" />
            <p className="whitespace-pre-wrap text-base font-medium leading-8 text-ink">{brief.narration.text}</p>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <span className="font-hand text-lg text-ink/50">
                {brief.narration.source === "local" ? "written by our local pencil" : "written by Sarvam AI"}
              </span>
              <span className="font-mono text-[10px] font-bold uppercase tracking-wide text-ink/40">{brief.dayKey}</span>
            </div>
            {audioUrl && <audio controls src={audioUrl} className="mt-3 w-full border-2 border-ink" />}
          </section>

          <section className="grid gap-4 sm:grid-cols-2" aria-label="Money">
            <div className="border-[3px] border-ink bg-coral p-4 shadow-brutal">
              <div className="flex items-start justify-between gap-2">
                <p className="font-mono text-[10px] font-bold uppercase tracking-wider text-ink/75">Waiting costs · 7 days</p>
                <Star className="h-5 w-5 -rotate-12" />
              </div>
              <p className="mt-2 font-display text-2xl leading-none sm:text-3xl">{formatMoney(brief.laterTax.totalMinor, brief.currency)}</p>
            </div>
            <div className="border-[3px] border-ink bg-sky p-4 shadow-brutal sm:translate-y-1">
              <div className="flex items-start justify-between gap-2">
                <p className="font-mono text-[10px] font-bold uppercase tracking-wider text-ink/75">At risk right now</p>
                <Sparkle className="h-5 w-5 rotate-12" />
              </div>
              <p className="mt-2 font-display text-2xl leading-none sm:text-3xl">{formatMoney(brief.exposure.totalExpectedRiskMinor, brief.currency)}</p>
            </div>
          </section>

          <section aria-labelledby="brief-do-first">
            <div className="mb-4 flex flex-wrap items-end gap-2">
              <h2 id="brief-do-first" className="font-display text-lg uppercase leading-none tracking-tight">
                Do these first
              </h2>
              <DoodleArrow className="h-9 w-10 -rotate-12 text-ink/70" />
            </div>
            {brief.topTasks.length === 0 ? (
              <div className="border-[3px] border-dashed border-ink bg-white/80 p-6 text-center shadow-brutal-sm">
                <Star className="mx-auto h-10 w-10 rotate-6 text-bubble" />
                <p className="mt-2 font-display text-lg uppercase">Nothing open</p>
                <p className="mt-1 text-sm font-medium text-ink/60">Enjoy the clear desk.</p>
              </div>
            ) : (
              <ol className="space-y-3">
                {brief.topTasks.slice(0, 5).map((task, index) => (
                  <li key={task.taskId}>
                    <Link href={`/tasks/${task.taskId}`} className="task-row-link flex items-center gap-3">
                      <span
                        className={`flex h-10 w-10 shrink-0 items-center justify-center border-[3px] border-ink font-display text-lg shadow-brutal-sm ${
                          RANK_COLORS[index % RANK_COLORS.length]
                        } ${index % 2 === 0 ? "-rotate-3" : "rotate-2"}`}
                      >
                        {index + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-base font-bold leading-tight">{task.title}</p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-ink/60">
                          <DeadlineText value={task.deadline} />
                          {task.estimatedMinutes !== null && (
                            <span className="font-mono text-[10px] font-bold uppercase tracking-wide">{task.estimatedMinutes} min</span>
                          )}
                        </div>
                      </div>
                      <ScoreBadge score={task.score} />
                    </Link>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </>
      )}
    </div>
  );
}
