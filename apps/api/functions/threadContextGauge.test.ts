/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { MAX_CONTEXT_TOKENS, shouldCompactContext } from "./lib/threadContext";

/**
 * The context gauge of one thread (lib/threadContext.ts): what the thread
 * carries against the 1M-token window, shown in the thread list, and the
 * compaction that replaces its older turns with a summary once it is full.
 *
 * Pinned here:
 *
 *  - a turn measures its own thread's messages and reports the gauge;
 *  - the thread list shows the measured gauge (0% until a turn measured it);
 *  - at the full mark a compaction summarizes the turns older than the newest
 *    window, records the cutoff it covers, and the gauge drops;
 *  - the prompt then carries the summary plus the turns after the cutoff.
 */

const modules = import.meta.glob("./**/*.ts");
type T = ReturnType<typeof convexTest>;

async function world() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const projectId = await ctx.db.insert("projects", { name: "P", workspacePath: "/tmp/p" });
    const agentId = await ctx.db.insert("agents", { name: "CTO", role: "cto", status: "idle", isEnabled: true });
    const taskId = await ctx.db.insert("tasks", { projectId, title: "T1", command: "do t1", status: "done" });
    return { projectId, agentId, taskId };
  });
  await t.mutation(api.projects.updateTeam, { projectId: ids.projectId, agentIds: [ids.agentId] });
  // The thread list reads the derived index: without a row there is no gauge.
  await t.mutation(api.threads.syncIndex, { projectId: ids.projectId });
  return { t, ...ids };
}

/** One turn of `chars` characters, written at `at` (its text). */
function say(t: T, chars: number, fields: { projectId: Id<"projects">; taskId: Id<"tasks">; at: number }): Promise<Id<"messages">> {
  return t.run((ctx) =>
    ctx.db.insert("messages", {
      authorType: fields.at % 2 === 0 ? "user" : "agent",
      content: String(fields.at).padEnd(chars, "x"),
      projectId: fields.projectId,
      taskId: fields.taskId,
    })
  );
}

type Gauge = { usage: { tokens: number; percent: number; maxTokens: number }; compactedAt: number | null };

/** The gauge the composer shows for one thread (api.threads.threadContext). */
async function gaugeOf(t: T, projectId: Id<"projects">, ref: { taskId?: Id<"tasks">; conversationId?: Id<"conversations"> }) {
  return (await t.query(api.threads.threadContext, { projectId, ...ref })) as Gauge | null;
}

describe("the context gauge of a thread", () => {
  test("a turn measures its own thread against the 1M window", async () => {
    const w = await world();
    await say(w.t, 4_000, { projectId: w.projectId, taskId: w.taskId, at: 10 });
    const ctx = await w.t.query(internal.chatContext.getContext, { projectId: w.projectId, taskId: w.taskId });
    expect(ctx.contextUsage).toEqual({ tokens: 1_000, percent: 0, maxTokens: MAX_CONTEXT_TOKENS });
    // Nothing measured the row yet: the thread reads as empty.
    expect((await gaugeOf(w.t, w.projectId, { taskId: w.taskId }))?.usage.percent).toBe(0);
  });

  test("the gauge follows what the thread's last turn recorded", async () => {
    const w = await world();
    await w.t.mutation(internal.threadContextUsage.record, { taskId: w.taskId, tokens: 450_000 });
    const gauge = await gaugeOf(w.t, w.projectId, { taskId: w.taskId });
    expect(gauge?.usage).toEqual({ tokens: 450_000, percent: 45, maxTokens: MAX_CONTEXT_TOKENS });
    expect(gauge?.compactedAt).toBeNull();
  });

  test("a full thread compacts: the summary replaces the older turns and the gauge drops", async () => {
    const w = await world();
    // 15 turns of 250k chars each: 62,500 tokens a turn, 937,500 in all (94%).
    const ids: Id<"messages">[] = [];
    for (let at = 100; at < 115; at += 1) {
      ids.push(await say(w.t, 250_000, { projectId: w.projectId, taskId: w.taskId, at }));
    }

    const before = await w.t.query(internal.chatContext.getContext, { projectId: w.projectId, taskId: w.taskId });
    const beforeUsage = before.contextUsage;
    if (!beforeUsage) throw new Error("expected the thread's context usage");
    expect(beforeUsage.tokens).toBe(937_500);
    expect(beforeUsage.percent).toBe(94);
    expect(shouldCompactContext(beforeUsage)).toBe(true);
    expect(before.contextSummary).toBeUndefined();

    const input = await w.t.query(internal.threadContextUsage.compactionInput, {
      projectId: w.projectId,
      taskId: w.taskId,
    });
    // Everything older than the newest 12 turns is summarized; one summarizer
    // call reads at most COMPACTION_INPUT_CHARS, so the newest one of those
    // three goes in and the cutoff moves to it.
    expect(input.turns).toHaveLength(1);
    expect(input.kept).toHaveLength(12);
    const summarised = await w.t.run((ctx) => ctx.db.get(ids[2]));
    const summaryAt = summarised!._creationTime;
    expect(input.summaryAt).toBe(summaryAt);

    const summary = "Summary of the first turns.";
    await w.t.mutation(internal.threadContextUsage.record, {
      taskId: w.taskId,
      tokens: 750_007,
      summary,
      summaryAt: input.summaryAt,
      summaryMessages: input.turns.length,
    });

    const gauge = await gaugeOf(w.t, w.projectId, { taskId: w.taskId });
    expect(gauge?.usage.percent).toBe(75);
    expect(gauge?.compactedAt).toBe(summaryAt);

    // The next turn carries the summary plus the 12 turns after the cutoff.
    const after = await w.t.query(internal.chatContext.getContext, { projectId: w.projectId, taskId: w.taskId });
    const afterUsage = after.contextUsage;
    if (!afterUsage) throw new Error("expected the thread's context usage");
    expect(after.contextSummary).toBe(summary);
    expect(afterUsage.tokens).toBe(750_007);
    expect(afterUsage.percent).toBe(75);
    expect(after.history).toHaveLength(12);
    expect(String(after.history[0].content).startsWith("103")).toBe(true);
  });
});
