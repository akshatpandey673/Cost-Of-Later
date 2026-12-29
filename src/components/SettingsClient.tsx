"use client";

import { useEffect, useState } from "react";
import { apiFetch, errorMessage } from "@/lib/client/api";
import { Scribble, Sparkle } from "@/components/doodles";

interface SettingsRow {
  currency: string;
  timezone: string;
  availableMinutesPerDay: number;
}

interface UserRow {
  name: string;
}

export function SettingsClient() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [currency, setCurrency] = useState("INR");
  const [timezone, setTimezone] = useState("Asia/Kolkata");
  const [minutes, setMinutes] = useState("90");
  const [aiReady, setAiReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setError(null);
      try {
        const [settingsResult, statusResult] = await Promise.all([
          apiFetch<{ user: UserRow; settings: SettingsRow }>("/api/settings"),
          apiFetch<{ sarvam: { apiKeyConfigured: boolean } }>("/api/sarvam/status")
        ]);
        if (cancelled) return;
        setName(settingsResult.user.name);
        setCurrency(settingsResult.settings.currency);
        setTimezone(settingsResult.settings.timezone);
        setMinutes(String(settingsResult.settings.availableMinutesPerDay));
        setAiReady(statusResult.sarvam.apiKeyConfigured);
      } catch (err) {
        if (!cancelled) setError(errorMessage(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!name.trim() || !currency.trim() || !timezone.trim()) {
      setError("Name, currency and timezone are required.");
      return;
    }
    setSaving(true);
    setError(null);
    setSaved(null);
    try {
      const result = await apiFetch<{ user: UserRow; settings: SettingsRow }>("/api/settings", {
        method: "PATCH",
        body: JSON.stringify({
          name: name.trim(),
          currency: currency.trim().toUpperCase(),
          timezone: timezone.trim(),
          availableMinutesPerDay: Math.min(720, Math.max(5, Math.round(Number(minutes) || 90)))
        })
      });
      setName(result.user.name);
      setCurrency(result.settings.currency);
      setTimezone(result.settings.timezone);
      setMinutes(String(result.settings.availableMinutesPerDay));
      setSaved("Saved.");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-7 pb-4">
      <div>
        <h1 className="page-title relative inline-block">
          Settings
          <Scribble className="absolute -bottom-2 left-0 h-3 w-24 text-lime" />
        </h1>
        <p className="mt-3 -rotate-1 font-hand text-xl text-ink/60">make it yours</p>
      </div>

      {loading ? (
        <div className="card flex items-center gap-3">
          <Sparkle className="h-7 w-7 animate-pulse text-bubble" />
          <p className="font-hand text-2xl">Loading…</p>
        </div>
      ) : (
        <>
          <form onSubmit={save} className="card relative space-y-4">
            <span className="tape -top-3 right-10 rotate-2" aria-hidden="true" />
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="field-label" htmlFor="settings-name">
                  Your name
                </label>
                <input id="settings-name" className="field-input" value={name} onChange={(e) => setName(e.target.value)} />
              </div>
              <div>
                <label className="field-label" htmlFor="settings-currency">
                  Currency
                </label>
                <input id="settings-currency" className="field-input" value={currency} onChange={(e) => setCurrency(e.target.value)} />
              </div>
              <div>
                <label className="field-label" htmlFor="settings-timezone">
                  Timezone
                </label>
                <input id="settings-timezone" className="field-input" value={timezone} onChange={(e) => setTimezone(e.target.value)} />
              </div>
              <div>
                <label className="field-label" htmlFor="settings-minutes">
                  Minutes available per day
                </label>
                <input id="settings-minutes" type="number" min={5} max={720} className="field-input" value={minutes} onChange={(e) => setMinutes(e.target.value)} />
              </div>
            </div>
            {error && (
              <p role="alert" className="border-2 border-ink bg-coral px-3 py-2 text-sm font-bold shadow-brutal-sm">
                {error}
              </p>
            )}
            {saved && (
              <p role="status" className="border-2 border-ink bg-lime px-3 py-2 text-sm font-bold shadow-brutal-sm">
                {saved}
              </p>
            )}
            <button type="submit" className="btn-primary" disabled={saving}>
              {saving ? "Saving…" : "Save"}
            </button>
          </form>

          <div className="card relative flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="section-title mb-1">Voice &amp; AI</h2>
              <p className="max-w-xl text-sm font-medium leading-relaxed text-ink/70">
                {aiReady
                  ? "Sarvam AI is on. Hindi and English audio capture, plus AI features, are ready."
                  : "AI is off. Add SARVAM_API_KEY to .env and restart to enable Hindi/English audio capture and AI features."}
              </p>
            </div>
            <span className={`sticker text-sm ${aiReady ? "-rotate-2 bg-lime" : "rotate-2 bg-coral"}`}>{aiReady ? "ON" : "OFF"}</span>
          </div>
        </>
      )}
    </div>
  );
}
