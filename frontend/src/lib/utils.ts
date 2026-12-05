import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

// ── Number formatters ─────────────────────────────────────────────────────────

/** Format a physical quantity. Returns "—" when value is null/undefined/NaN. */
export function fmt(
  value: number | null | undefined,
  opts?: Intl.NumberFormatOptions,
): string {
  if (value == null || !Number.isFinite(value)) return "—"
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 2, ...opts }).format(value)
}

/** Compact large numbers: 1 234 567 → "1.23 M" */
export function fmtCompact(value: number | null | undefined, unit = ""): string {
  if (value == null || !Number.isFinite(value)) return "—"
  const abs = Math.abs(value)
  if (abs >= 1e9) return `${fmt(value / 1e9)} G${unit}`
  if (abs >= 1e6) return `${fmt(value / 1e6)} M${unit}`
  if (abs >= 1e3) return `${fmt(value / 1e3)} k${unit}`
  return `${fmt(value)}${unit ? " " + unit : ""}`
}

/** Format seconds → "1 m 23 s" */
export function fmtDuration(seconds: number | null | undefined): string {
  if (seconds == null) return "—"
  if (seconds < 60) return `${seconds.toFixed(1)} s`
  return `${Math.floor(seconds / 60)} m ${Math.round(seconds % 60)} s`
}

/** Format water cut fraction → "43.2 %" */
export function fmtPct(fraction: number | null | undefined, dp = 1): string {
  if (fraction == null || !Number.isFinite(fraction)) return "—"
  return `${(fraction * 100).toFixed(dp)} %`
}

/** Clamp a value to [min, max]. */
export function clamp(v: number, min: number, max: number): number {
  return Math.min(Math.max(v, min), max)
}

/** Map a value from [inMin,inMax] to [outMin,outMax]. */
export function remap(v: number, inMin: number, inMax: number, outMin: number, outMax: number): number {
  if (inMax === inMin) return outMin
  return outMin + ((v - inMin) / (inMax - inMin)) * (outMax - outMin)
}
