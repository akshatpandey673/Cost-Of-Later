"use client";

import { useEffect, useState } from "react";
import { apiFetch, errorMessage } from "@/lib/client/api";
import { formatDate } from "@/lib/dates";
import { RECURRENCE_FREQUENCIES } from "@/lib/types";
import { LoopIcon, Scribble } from "@/components/doodles";

interface RecurrenceRow {
  id: string;
  title: string;
  frequency: string;
  interval: number;
  dayOfWeek: number | null;
  dayOfMonth: number | null;
  nextRunAt: string;
  active: boolean;
}

function scheduleText(row: RecurrenceRow): string {
  const many = row.interval > 1;
  const every = many ? `every ${row.interval} ` : "every ";
  if (row.frequency === "daily") return many ? `${every}days` : "every day";
  if (row.frequency === "weekly") return `${every}week${many ? "s" : ""}`;
  if (row.frequency === "monthly") return `${every}month${many ? "s" : ""}`;
  if (row.frequency === "yearly") return `${every}year${many ? "s" : ""}`;
  return row.frequency;
}

export function RecurrencesClient() {
  const [rows, setRows] = useState<RecurrenceRow[]>([]);
  const [title, setTitle] = useState("");
  const [frequency, setFrequency] = useState("monthly");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setError(null);
    try {
      const result = await apiFetch<{ recurrences: RecurrenceRow[] }>("/api/recurrences");
      setRows(result.recurrences);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function add(event: React.FormEvent) {
    event.preventDefault();
    if (!title.trim()) {
      setError("Give the repeat a name.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await apiFetch("/api/recurrences", {
        method: "POST",
        body: JSON.stringify({ title: title.trim(), frequency, interval: 1, deadlineOffsetDays: 0, generateNow: true })
      });
      setTitle("");
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function toggle(row: RecurrenceRow) {
    try {
      await apiFetch(`/api/recurrences/${row.id}`, { method: "PATCH", body: JSON.stringify({ active: !row.active }) });
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function remove(row: RecurrenceRow) {
    try {
      await apiFetch(`/api/recurrences/${row.id}`, { method: "DELETE" });
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <div className="space-y-7 pb-4">
      <div>
        <h1 className="page-title relative inline-block">
          Repeating tasks
          <Scribble className="absolute -bottom-2 left-0 h-3 w-32 text-grape" />
        </h1>
        <p className="mt-3 -rotate-1 font-hand text-xl text-ink/60">set it and forget it</p>
      </div>

      <form onSubmit={add} className="card relative space-y-4">
        <span className="tape -top-3 left-8 -rotate-2" aria-hidden="true" />
        <h2 className="section-title mb-0">Add a repeat</h2>
        <div className="grid gap-4 sm:grid-cols-[1fr_180px]">
          <div>
            <label className="field-label" htmlFor="repeat-title">
              What repeats?
            </label>
            <input
              id="repeat-title"
              className="field-input"
              placeholder="e.g. Pay rent"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={200}
            />
          </div>
          <div>
            <label className="field-label" htmlFor="repeat-frequency">
              How often
            </label>
            <select id="repeat-frequency" className="field-input" value={frequency} onChange={(e) => setFrequency(e.target.value)}>
              {RECURRENCE_FREQUENCIES.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </div>
        </div>
        {error && (
          <p role="alert" className="border-2 border-ink bg-coral px-3 py-2 text-sm font-bold shadow-brutal-sm">
            {error}
          </p>
        )}
        <button type="submit" className="btn-primary" disabled={busy}>
          {busy ? "Adding…" : "Add repeat"}
        </button>
      </form>

      <section aria-labelledby="your-repeats">
        <h2 id="your-repeats" className="mb-4 font-display text-lg uppercase leading-none tracking-tight">
          Your repeats
        </h2>
        {loading ? (
          <div className="card">
            <p className="font-hand text-2xl">Loading…</p>
          </div>
        ) : rows.length === 0 ? (
          <div className="border-[3px] border-dashed border-ink bg-white/80 p-8 text-center shadow-brutal-sm">
            <LoopIcon className="mx-auto h-9 w-9 -rotate-12 text-bubble" />
            <p className="mt-2 font-display text-lg uppercase">No repeats yet</p>
            <p className="mt-1 text-sm font-medium text-ink/60">Add rent, bills, or anything that comes back around.</p>
          </div>
        ) : (
          <ul className="space-y-3">
            {rows.map((row, index) => (
              <li
                key={row.id}
                className={`flex flex-wrap items-center justify-between gap-3 border-[3px] border-ink p-3 shadow-brutal-sm sm:p-4 ${
                  row.active ? (index % 2 === 0 ? "bg-white" : "bg-cream") : "bg-ink/10"
                }`}
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span
                    className={`flex h-10 w-10 shrink-0 items-center justify-center border-[3px] border-ink shadow-brutal-sm ${
                      index % 2 === 0 ? "bg-grape -rotate-3" : "bg-bubble rotate-2"
                    } ${row.active ? "" : "opacity-50"}`}
                  >
                    <LoopIcon className="h-5 w-5" />
                  </span>
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-bold">
                      <span className={row.active ? "" : "line-through decoration-2"}>{row.title}</span>
                      {!row.active && <span className="badge bg-white">paused</span>}
                    </p>
                    <p className="mt-1 font-mono text-[10px] font-bold uppercase tracking-wide text-ink/50">
                      {scheduleText(row)} · next {formatDate(row.nextRunAt)}
                    </p>
                  </div>
                </div>
                <div className="flex gap-2">
                  <button type="button" className="btn-secondary px-2.5 py-1 text-[11px]" onClick={() => void toggle(row)}>
                    {row.active ? "Pause" : "Resume"}
                  </button>
                  <button type="button" className="btn-danger px-2.5 py-1 text-[11px]" onClick={() => void remove(row)}>
                    Delete
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
