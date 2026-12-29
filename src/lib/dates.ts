export const DAY_MS = 24 * 60 * 60 * 1000;
export const HOUR_MS = 60 * 60 * 1000;

export function toDate(value: Date | string | number): Date {
  if (value instanceof Date) return new Date(value.getTime());
  return new Date(value);
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS);
}

export function addMs(date: Date, ms: number): Date {
  return new Date(date.getTime() + ms);
}

export function startOfUtcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

export function dayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function formatDate(value: Date | string | null | undefined): string {
  if (!value) return "No deadline";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "Invalid date";
  return date.toISOString().slice(0, 10);
}

export function formatDateTime(value: Date | string | null | undefined): string {
  if (!value) return "-";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "Invalid date";
  return date.toISOString().slice(0, 16).replace("T", " ") + " UTC";
}

/**
 * Parses a date-only string (YYYY-MM-DD) as the end of that UTC day, so a task
 * "due on 2026-01-10" is still on time throughout 2026-01-10.
 */
export function parseDeadline(input: string | null | undefined): Date | null {
  if (!input) return null;
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const date = new Date(`${trimmed}T23:59:59.999Z`);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  const date = new Date(trimmed);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function parseDateOnly(input: string | null | undefined): Date | null {
  if (!input) return null;
  const date = new Date(`${input.trim()}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function daysUntil(deadline: Date | string | null | undefined, now: Date = new Date()): number | null {
  if (!deadline) return null;
  const target = deadline instanceof Date ? deadline : new Date(deadline);
  if (Number.isNaN(target.getTime())) return null;
  return (target.getTime() - now.getTime()) / DAY_MS;
}

export function isOverdue(deadline: Date | string | null | undefined, now: Date = new Date()): boolean {
  const days = daysUntil(deadline, now);
  return days !== null && days < 0;
}

export function isDueWithin(deadline: Date | string | null | undefined, now: Date, days: number): boolean {
  const d = daysUntil(deadline, now);
  return d !== null && d >= 0 && d <= days;
}

/**
 * Adds months while clamping the day to the last day of the target month.
 */
export function addMonthsClamped(date: Date, months: number, preferredDay?: number | null): Date {
  const day = preferredDay ?? date.getUTCDate();
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + months;
  const firstOfTarget = new Date(Date.UTC(year, month, 1, date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds(), date.getUTCMilliseconds()));
  const lastDay = new Date(Date.UTC(firstOfTarget.getUTCFullYear(), firstOfTarget.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(
    Date.UTC(
      firstOfTarget.getUTCFullYear(),
      firstOfTarget.getUTCMonth(),
      Math.min(Math.max(1, day), lastDay),
      date.getUTCHours(),
      date.getUTCMinutes(),
      date.getUTCSeconds(),
      date.getUTCMilliseconds()
    )
  );
}

export function startOfIsoWeek(date: Date): Date {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay();
  const diff = day === 0 ? -6 : 1 - day;
  return addDays(d, diff);
}

export function ageInDays(createdAt: Date | string, now: Date = new Date()): number {
  const created = createdAt instanceof Date ? createdAt : new Date(createdAt);
  return (now.getTime() - created.getTime()) / DAY_MS;
}

export function formatDuration(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined) return "unknown";
  if (minutes < 60) return `${Math.round(minutes)} min`;
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}
