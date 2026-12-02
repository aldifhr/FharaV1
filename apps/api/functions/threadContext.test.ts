import { describe, expect, test } from "vitest";
import {
  COMPACT_AT_PERCENT,
  DIGEST_MAX_CHARS,
  MAX_CONTEXT_TOKENS,
  THREAD_CONTEXT_KEEP,
  carriedTokens,
  compactionDigest,
  compactionTranscript,
  contextUsage,
  olderTurns,
  shouldCompactContext,
  summarisedTurns,
  tokensOf,
} from "./lib/threadContext";

/** The gauge of one thread's context: 1M tokens, 0–100%, compact at 90%. */
describe("context usage", () => {
  test("the window is 1M tokens and the percent is a whole number capped at 100", () => {
    expect(MAX_CONTEXT_TOKENS).toBe(1_000_000);
    expect(contextUsage(0)).toEqual({ tokens: 0, percent: 0, maxTokens: 1_000_000 });
    expect(contextUsage(500_000).percent).toBe(50);
    expect(contextUsage(1_000_000).percent).toBe(100);
    expect(contextUsage(1_500_000)).toEqual({ tokens: 1_500_000, percent: 100, maxTokens: 1_000_000 });
    expect(contextUsage(-5).tokens).toBe(0);
    expect(contextUsage(4_000).percent).toBe(0);
  });

  test("a thread compacts at the full mark, never before, and a missing gauge never does", () => {
    expect(COMPACT_AT_PERCENT).toBe(90);
    expect(shouldCompactContext({ percent: 89 })).toBe(false);
    expect(shouldCompactContext({ percent: 90 })).toBe(true);
    expect(shouldCompactContext({ percent: 100 })).toBe(true);
    expect(shouldCompactContext(undefined)).toBe(false);
    expect(shouldCompactContext(null)).toBe(false);
  });

  test("what a thread carries is its summary plus the turns after it", () => {
    expect(tokensOf(["abcd", undefined, ""])).toBe(1);
    expect(carriedTokens(undefined, ["abcdefgh"])).toBe(2);
    expect(carriedTokens("summary", ["abcdefgh"])).toBe(4);
  });
});

/** Which turns a compaction replaces, and what it hands the summarizer. */
describe("compaction window", () => {
  const turns = Array.from({ length: 15 }, (_, index) => ({ content: `${index}` }));

  test("the newest turns stay verbatim and the older ones are summarized", () => {
    expect(THREAD_CONTEXT_KEEP).toBe(12);
    expect(olderTurns(turns)).toHaveLength(3);
    expect(olderTurns(turns, 2)).toHaveLength(13);
    expect(olderTurns(turns, 99)).toEqual([]);
    expect(summarisedTurns(turns)).toHaveLength(3);
  });

  test("a turn bigger than the cap is still summarized, so compaction makes progress", () => {
    const huge = [{ content: "x".repeat(5_000) }, { content: "x".repeat(5_000) }, { content: "x".repeat(5_000) }];
    expect(summarisedTurns(huge, 0, 1_000)).toEqual([huge[2]]);
  });

  test("the digest clips a thread with no model answer, and carries the earlier summary", () => {
    const long = [{ authorType: "user", content: "y".repeat(400) }, { authorType: "agent", content: "done" }];
    const digest = compactionDigest(long);
    expect(digest.startsWith("Earlier in this thread (2 messages):")).toBe(true);
    expect(digest).toContain("- User: ");
    expect(digest).toContain("- Agent: done");
    expect(digest.length).toBeLessThanOrEqual(DIGEST_MAX_CHARS);
    expect(compactionDigest(long, 40).length).toBeLessThanOrEqual(40);
    const transcript = compactionTranscript(long, "the earlier summary");
    expect(transcript.startsWith("Summary of the turns before these:\nthe earlier summary")).toBe(true);
    expect(transcript).toContain("Agent: done");
    expect(compactionTranscript(long)).not.toContain("Summary of the turns");
  });
});
