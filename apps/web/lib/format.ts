/**
 * Shared date/time formatting for the UI. Formats are fixed (not the
 * browser locale) so labels read the same everywhere: 24-hour "14:05"
 * times and "Nov 9" dates.
 */

/** "14:05" */
export function clockTime(ms: number): string {
  return new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

/** "Nov 9" */
export function shortDate(ms: number): string {
  return new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** True when `ms` falls on the same calendar day as `reference` (default now). */
export function isSameDay(ms: number, reference: number = Date.now()): boolean {
  return new Date(ms).toDateString() === new Date(reference).toDateString();
}

/** How long ago: "just now", "12m ago", "3h ago", "2d ago"; "—" without a time. */
export function timeAgo(ms: number | null | undefined): string {
  if (!ms) return "—";
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}
