/**
 * Money is stored and calculated in integer minor units (paise for INR).
 * Helpers here convert from major units at API/UI boundaries only.
 */
export function toMinor(major: number): number {
  if (!Number.isFinite(major)) return 0;
  return Math.round(major * 100);
}

export function toMajor(minor: number): number {
  return Math.round(minor) / 100;
}

export function formatMoney(minor: number | null | undefined, currency = "INR", opts?: { compact?: boolean }): string {
  const value = (minor ?? 0) / 100;
  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency,
      maximumFractionDigits: opts?.compact ? 0 : 2
    }).format(value);
  } catch {
    return `${currency} ${value.toFixed(2)}`;
  }
}

export function formatSignedMoney(minor: number, currency = "INR"): string {
  const sign = minor > 0 ? "+" : minor < 0 ? "-" : "";
  return `${sign}${formatMoney(Math.abs(minor), currency)}`;
}

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function percent(value: number): string {
  return `${Math.round(clamp(value, 0, 1) * 100)}%`;
}
