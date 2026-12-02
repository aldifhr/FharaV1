/**
 * The context gauge the composer shows beside Send: the percent of the thread's
 * 1M-token window it carries (the backend measures it in lib/threadContext.ts
 * and compacts the thread at the same point). The tokens ride in the tooltip,
 * and the icon next to the percent is the composer's (ChatComposer).
 */
export type ThreadContextUsage = { tokens: number; percent: number; maxTokens: number };

/** The percent the backend compacts a thread at (lib/threadContext.ts). */
export const CONTEXT_FULL_PERCENT = 90;

export interface ContextLabel {
  /** "12%" — the row's gauge. */
  text: string;
  /** "Context: 120,000 of 1,000,000 tokens (12%)". */
  title: string;
  /** At or past the compaction point: the row reads in the warning tone. */
  full: boolean;
}

/** The row's gauge, or null for a thread with nothing measured or nothing carried. */
export function contextLabel(usage?: ThreadContextUsage | null): ContextLabel | null {
  if (!usage || !Number.isFinite(usage.percent) || !Number.isFinite(usage.tokens)) return null;
  const percent = Math.min(100, Math.max(0, Math.round(usage.percent)));
  if (usage.tokens <= 0 && percent <= 0) return null;
  const tokens = Math.max(0, Math.round(usage.tokens));
  const max = Math.round(usage.maxTokens);
  return {
    text: `${percent}%`,
    title: `Context: ${tokens.toLocaleString("en-US")} of ${max.toLocaleString("en-US")} tokens (${percent}%)`,
    full: percent >= CONTEXT_FULL_PERCENT,
  };
}
