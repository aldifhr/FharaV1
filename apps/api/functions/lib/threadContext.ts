/**
 * The context a thread carries against the model's window: 1M tokens, the
 * gauge the thread list shows (0–100%) and the point where the thread is
 * compacted.
 *
 * What the gauge measures is what the thread still carries: the summary a
 * compaction wrote plus every message after it. Compaction keeps the newest
 * turns verbatim and replaces the older ones with the summary, so a compacted
 * thread reads small again and the same number decides both.
 */
import { estimateTokens } from "./contextSnapshot";

/** The window one thread's context is measured against. */
export const MAX_CONTEXT_TOKENS = 1_000_000;

/**
 * Compaction runs here rather than at 100%: the turn that compacts adds its
 * own tokens to the window, so a thread waiting for a full window would
 * overflow on the turn meant to shrink it.
 */
export const COMPACT_AT_PERCENT = 90;

/** Turns a compaction keeps verbatim (the window the chat prompt builds). */
export const THREAD_CONTEXT_KEEP = 12;

/** Most messages one measurement reads; a longer tail compacts and shrinks. */
export const CONTEXT_MEASURE_LIMIT = 2000;

/** Most characters one compaction hands to the summarizer. */
export const COMPACTION_INPUT_CHARS = 60_000;

/** Cap on the deterministic digest, used when no model answered. */
export const DIGEST_MAX_CHARS = 4000;

export interface ContextUsage {
  tokens: number;
  percent: number;
  maxTokens: number;
}

/** Chars/4, the same estimate the snapshot recorder uses (lib/contextSnapshot). */
export function tokensOf(chunks: Array<string | undefined>): number {
  return chunks.reduce<number>((sum, text) => sum + estimateTokens(text ?? ""), 0);
}

/** The gauge: tokens against the 1M window, a whole percent capped at 100. */
export function contextUsage(tokens: number): ContextUsage {
  const used = Math.max(0, Math.round(tokens));
  return {
    tokens: used,
    percent: Math.min(100, Math.round((used / MAX_CONTEXT_TOKENS) * 100)),
    maxTokens: MAX_CONTEXT_TOKENS,
  };
}

/** What the thread carries: its summary plus the messages written after it. */
export function carriedTokens(summary: string | undefined, contents: Array<string | undefined>): number {
  return tokensOf([summary, ...contents]);
}

export function shouldCompactContext(usage: Pick<ContextUsage, "percent"> | undefined | null): boolean {
  return (usage?.percent ?? 0) >= COMPACT_AT_PERCENT;
}

/** The turns a compaction summarizes: everything before the newest `keep`. */
export function olderTurns<T>(turns: T[], keep = THREAD_CONTEXT_KEEP): T[] {
  return turns.slice(0, Math.max(0, turns.length - keep));
}

/**
 * The newest turns a summarizer may read, oldest first: everything before the
 * kept window, but no more than `cap` characters (the oldest turns of a huge
 * thread are dropped rather than overflowing the summarizer's own window). A
 * single turn larger than the cap is still summarized, so a compaction always
 * makes progress — the digest clips it when no model answers.
 */
export function summarisedTurns<T extends { content?: string }>(turns: T[], keep = THREAD_CONTEXT_KEEP, cap = COMPACTION_INPUT_CHARS): T[] {
  const older = olderTurns(turns, keep);
  let chars = 0;
  let start = older.length;
  while (start > 0) {
    const next = (older[start - 1].content ?? "").length;
    if (chars > 0 && chars + next > cap) break;
    chars += next;
    start -= 1;
  }
  return older.slice(start);
}

/** One clipped line per summarized turn: the summary when no model answered. */
export function compactionDigest(
  turns: Array<{ authorType: string; content?: string }>,
  cap = DIGEST_MAX_CHARS
): string {
  let text = `Earlier in this thread (${turns.length} messages):`;
  for (const turn of turns) {
    const who = turn.authorType === "user" ? "User" : "Agent";
    const line = (turn.content ?? "").replace(/\s+/g, " ").trim();
    const clipped = `${who}: ${line.length > 200 ? `${line.slice(0, 200)}…` : line}`;
    if (text.length + clipped.length + 3 > cap) break;
    text += `\n- ${clipped}`;
  }
  return text;
}

/** The instructions a thread compaction sends to the pool's cheapest model. */
export const COMPACTION_SYSTEM_PROMPT = [
  "Summarise the earlier turns of a chat thread for the agent that continues it.",
  "Keep every decision, requirement, file path, command result and open question;",
  "drop greetings, acknowledgements and repetition.",
  "Write plain text, at most 400 words, no preamble and no headings.",
].join(" ");

/**
 * The transcript handed to the summarizer, oldest first. An earlier summary
 * rides first so a second compaction carries what the first one kept.
 */
export function compactionTranscript(turns: Array<{ authorType: string; content?: string }>, earlier?: string): string {
  const body = turns
    .map((turn) => `${turn.authorType === "user" ? "User" : "Agent"}: ${(turn.content ?? "").trim()}`)
    .join("\n\n");
  return earlier?.trim() ? `Summary of the turns before these:\n${earlier.trim()}\n\n${body}` : body;
}
