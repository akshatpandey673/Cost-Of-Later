"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { apiFetch, errorMessage } from "@/lib/client/api";
import { toMinor } from "@/lib/money";
import { CATEGORIES, CATEGORY_LABELS, ENERGY_LEVELS } from "@/lib/types";
import { MicIcon, Sparkle } from "@/components/doodles";
import type { VoiceCaptureResult } from "@/lib/capture/service";

function num(value: string): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function majorFromMinor(minor: number | null | undefined): string {
  if (minor === null || minor === undefined || minor === 0) return "";
  return String(minor / 100);
}

function percentFromProbability(probability: number | null | undefined): string {
  if (probability === null || probability === undefined || probability === 0) return "";
  return String(Math.round(probability * 1000) / 10);
}

function dateInputValue(value: string | null | undefined): string {
  if (!value) return "";
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return trimmed.slice(0, 10);
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? "" : parsed.toISOString().slice(0, 10);
}

export function TaskCreateForm({ compact = false }: { compact?: boolean }) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("other");
  const [deadline, setDeadline] = useState("");
  const [minutes, setMinutes] = useState("");
  const [confirmedPenalty, setConfirmedPenalty] = useState("");
  const [potentialLoss, setPotentialLoss] = useState("");
  const [lossProbability, setLossProbability] = useState("");
  const [confirmedBenefit, setConfirmedBenefit] = useState("");
  const [potentialBenefit, setPotentialBenefit] = useState("");
  const [successProbability, setSuccessProbability] = useState("");
  const [completionCost, setCompletionCost] = useState("");
  const [dailyDelayCost, setDailyDelayCost] = useState("");
  const [mentalLoad, setMentalLoad] = useState("");
  const [energy, setEnergy] = useState("");
  const [extraOpen, setExtraOpen] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceNote, setVoiceNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const idBase = compact ? "quick-task" : "new-task";

  function resetForm() {
    setTitle("");
    setDescription("");
    setCategory("other");
    setDeadline("");
    setMinutes("");
    setConfirmedPenalty("");
    setPotentialLoss("");
    setLossProbability("");
    setConfirmedBenefit("");
    setPotentialBenefit("");
    setSuccessProbability("");
    setCompletionCost("");
    setDailyDelayCost("");
    setMentalLoad("");
    setEnergy("");
    setExtraOpen(false);
    setVoiceNote(null);
    if (fileRef.current) fileRef.current.value = "";
  }

  async function handleAudio(file: File) {
    setListening(true);
    setVoiceNote(null);
    setError(null);
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("persist", "false");
      const result = await apiFetch<VoiceCaptureResult>("/api/capture/voice", { method: "POST", body: form });
      const draft = result.drafts[0];
      if (!draft) {
        setVoiceNote("No task could be understood from that audio. Try again with a clearer recording.");
        return;
      }
      if (draft.title) setTitle(draft.title);
      if (draft.description) setDescription(draft.description);
      if (draft.category) setCategory(draft.category);
      setDeadline(dateInputValue(draft.deadline));
      setMinutes(draft.estimatedMinutes === null || draft.estimatedMinutes === undefined ? "" : String(draft.estimatedMinutes));
      const v = draft.valuation;
      const nextConfirmedPenalty = majorFromMinor(v?.confirmedPenaltyMinor);
      const nextPotentialLoss = majorFromMinor(v?.potentialLossMinor);
      const nextLossProbability = percentFromProbability(v?.lossProbability);
      const nextConfirmedBenefit = majorFromMinor(v?.confirmedBenefitMinor);
      const nextPotentialBenefit = majorFromMinor(v?.potentialBenefitMinor);
      const nextSuccessProbability = percentFromProbability(v?.successProbability);
      const nextCompletionCost = majorFromMinor(v?.completionCostMoneyMinor);
      const nextDailyDelayCost = majorFromMinor(v?.dailyDelayCostMinor);
      const nextMentalLoad = v?.mentalLoad ? String(v.mentalLoad) : "";
      setConfirmedPenalty(nextConfirmedPenalty);
      setPotentialLoss(nextPotentialLoss);
      setLossProbability(nextLossProbability);
      setConfirmedBenefit(nextConfirmedBenefit);
      setPotentialBenefit(nextPotentialBenefit);
      setSuccessProbability(nextSuccessProbability);
      setCompletionCost(nextCompletionCost);
      setDailyDelayCost(nextDailyDelayCost);
      setMentalLoad(nextMentalLoad);
      setEnergy(draft.energyRequired ?? v?.energyRequired ?? "");
      const hasValue = Boolean(
        nextConfirmedPenalty ||
          nextPotentialLoss ||
          nextConfirmedBenefit ||
          nextPotentialBenefit ||
          nextCompletionCost ||
          nextDailyDelayCost ||
          nextMentalLoad ||
          draft.energyRequired ||
          v?.energyRequired
      );
      setExtraOpen(hasValue);
      setVoiceNote(
        result.drafts.length > 1
          ? `Filled from audio (${result.drafts.length} tasks heard, showing the first). Missing details were left blank.`
          : "Filled from audio (Hindi is auto-translated to English). Missing details were left blank — edit anything you like."
      );
      if (fileRef.current) fileRef.current.value = "";
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setListening(false);
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!title.trim()) {
      setError("Give the task a short title, or add it by audio.");
      return;
    }
    setBusy(true);
    setError(null);
    const hasValuation =
      [confirmedPenalty, potentialLoss, confirmedBenefit, potentialBenefit, completionCost, dailyDelayCost, mentalLoad].some((v) => num(v) > 0) ||
      Boolean(energy);
    const payload: Record<string, unknown> = {
      title: title.trim(),
      description: description.trim() || undefined,
      category,
      deadline: deadline || null,
      estimatedMinutes: minutes.trim() === "" ? null : Math.max(0, Math.round(num(minutes))),
      energyRequired: energy || null
    };
    if (hasValuation) {
      payload.valuation = {
        confirmedPenaltyMinor: toMinor(Math.max(0, num(confirmedPenalty))),
        potentialLossMinor: toMinor(Math.max(0, num(potentialLoss))),
        lossProbability: Math.min(1, Math.max(0, num(lossProbability) / 100)),
        confirmedBenefitMinor: toMinor(Math.max(0, num(confirmedBenefit))),
        potentialBenefitMinor: toMinor(Math.max(0, num(potentialBenefit))),
        successProbability: Math.min(1, Math.max(0, num(successProbability) / 100)),
        completionCostMoneyMinor: toMinor(Math.max(0, num(completionCost))),
        dailyDelayCostMinor: toMinor(Math.max(0, num(dailyDelayCost))),
        mentalLoad: Math.min(100, Math.max(0, Math.round(num(mentalLoad)))),
        ...(energy ? { energyRequired: energy } : {})
      };
    }
    try {
      const result = await apiFetch<{ task: { id: string } }>("/api/tasks", { method: "POST", body: JSON.stringify(payload) });
      resetForm();
      if (!compact) {
        router.push(`/tasks/${result.task.id}`);
      } else {
        router.refresh();
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div>
        <label className="field-label" htmlFor={`${idBase}-title`}>
          What&apos;s on your mind?
        </label>
        <input
          id={`${idBase}-title`}
          className="field-input"
          placeholder="e.g. Pay electricity bill"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={200}
        />
      </div>

      <div className="audio-box">
        <label className={`btn bg-tangerine ${listening ? "pointer-events-none opacity-60" : ""}`}>
          <MicIcon className="h-5 w-5" />
          {listening ? "Listening…" : "Add by audio"}
          <input
            ref={fileRef}
            type="file"
            accept="audio/*"
            className="hidden"
            disabled={listening || busy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleAudio(file);
            }}
          />
        </label>
        <p className="min-w-0 flex-1 text-sm font-medium leading-snug text-ink/70">
          Speak in <span className="font-bold text-ink">English, Hindi or Hinglish</span> — we translate it to English and fill the form.
        </p>
        <Sparkle className="hidden h-7 w-7 -rotate-12 shrink-0 text-bubble sm:block" aria-hidden="true" />
      </div>

      {voiceNote && (
        <p role="status" className="border-2 border-ink bg-lime px-3 py-2 text-sm font-semibold shadow-brutal-sm">
          {voiceNote}
        </p>
      )}

      <div>
        <label className="field-label" htmlFor={`${idBase}-description`}>
          Notes <span className="normal-case tracking-normal text-ink/40">(optional)</span>
        </label>
        <textarea
          id={`${idBase}-description`}
          className="field-input"
          rows={compact ? 2 : 3}
          placeholder="Any details you already know"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <label className="field-label" htmlFor={`${idBase}-category`}>
            Category
          </label>
          <select id={`${idBase}-category`} className="field-input" value={category} onChange={(e) => setCategory(e.target.value)}>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {CATEGORY_LABELS[c]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="field-label" htmlFor={`${idBase}-deadline`}>
            Deadline
          </label>
          <input id={`${idBase}-deadline`} type="date" className="field-input" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
        </div>
        <div>
          <label className="field-label" htmlFor={`${idBase}-minutes`}>
            Minutes
          </label>
          <input
            id={`${idBase}-minutes`}
            type="number"
            min={0}
            className="field-input"
            placeholder="e.g. 30"
            value={minutes}
            onChange={(e) => setMinutes(e.target.value)}
          />
        </div>
      </div>

      <button type="button" className="btn-ghost" onClick={() => setExtraOpen((v) => !v)} aria-expanded={extraOpen}>
        {extraOpen ? "Hide value details ↑" : "Value details (optional) ↓"}
      </button>

      {extraOpen && (
        <div className="grid gap-4 border-2 border-dashed border-ink bg-paper p-4 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label className="field-label" htmlFor={`${idBase}-penalty`}>Late fee / confirmed penalty</label>
            <input id={`${idBase}-penalty`} type="number" min={0} step="0.01" className="field-input" value={confirmedPenalty} onChange={(e) => setConfirmedPenalty(e.target.value)} />
          </div>
          <div>
            <label className="field-label" htmlFor={`${idBase}-benefit`}>Confirmed benefit</label>
            <input id={`${idBase}-benefit`} type="number" min={0} step="0.01" className="field-input" value={confirmedBenefit} onChange={(e) => setConfirmedBenefit(e.target.value)} />
          </div>
          <div>
            <label className="field-label" htmlFor={`${idBase}-cost`}>Cost to complete</label>
            <input id={`${idBase}-cost`} type="number" min={0} step="0.01" className="field-input" value={completionCost} onChange={(e) => setCompletionCost(e.target.value)} />
          </div>
          <div>
            <label className="field-label" htmlFor={`${idBase}-potential-loss`}>Potential loss</label>
            <input id={`${idBase}-potential-loss`} type="number" min={0} step="0.01" className="field-input" value={potentialLoss} onChange={(e) => setPotentialLoss(e.target.value)} />
          </div>
          <div>
            <label className="field-label" htmlFor={`${idBase}-loss-prob`}>Loss chance (%)</label>
            <input id={`${idBase}-loss-prob`} type="number" min={0} max={100} className="field-input" value={lossProbability} onChange={(e) => setLossProbability(e.target.value)} />
          </div>
          <div>
            <label className="field-label" htmlFor={`${idBase}-daily-delay`}>Cost per day of delay</label>
            <input id={`${idBase}-daily-delay`} type="number" min={0} step="0.01" className="field-input" value={dailyDelayCost} onChange={(e) => setDailyDelayCost(e.target.value)} />
          </div>
          <div>
            <label className="field-label" htmlFor={`${idBase}-potential-benefit`}>Potential benefit</label>
            <input id={`${idBase}-potential-benefit`} type="number" min={0} step="0.01" className="field-input" value={potentialBenefit} onChange={(e) => setPotentialBenefit(e.target.value)} />
          </div>
          <div>
            <label className="field-label" htmlFor={`${idBase}-success-prob`}>Success chance (%)</label>
            <input id={`${idBase}-success-prob`} type="number" min={0} max={100} className="field-input" value={successProbability} onChange={(e) => setSuccessProbability(e.target.value)} />
          </div>
          <div>
            <label className="field-label" htmlFor={`${idBase}-mental-load`}>Mental load (0–100)</label>
            <input id={`${idBase}-mental-load`} type="number" min={0} max={100} className="field-input" value={mentalLoad} onChange={(e) => setMentalLoad(e.target.value)} />
          </div>
          <div>
            <label className="field-label" htmlFor={`${idBase}-energy`}>Energy needed</label>
            <select id={`${idBase}-energy`} className="field-input" value={energy} onChange={(e) => setEnergy(e.target.value)}>
              <option value="">Not set</option>
              {ENERGY_LEVELS.map((level) => (
                <option key={level} value={level}>
                  {level}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="border-2 border-ink bg-coral px-3 py-2 text-sm font-bold shadow-brutal-sm">
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3 pt-1">
        <button type="submit" className="btn-primary w-full sm:w-auto" disabled={busy || listening}>
          {busy ? "Adding…" : "Add task →"}
        </button>
        <span className="hidden font-hand text-lg leading-none text-ink/50 sm:inline">takes 10 seconds</span>
      </div>
    </form>
  );
}
