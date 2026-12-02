/**
 * A thread's context in the database (lib/threadContext.ts): what a compaction
 * summarizes, and the gauge the thread list shows.
 *
 * `compactionInput` hands the caller (chat.ts, through lib/threadCompaction.ts)
 * the turns one summary replaces and the cutoff it covers; `record` writes the
 * summary back onto the thread row and stores the measured gauge. Both are
 * internal: the thread list reads the stored gauge and the next turn reads the
 * summary through `chatContext.getContext`.
 */
import { internalMutation, internalQuery } from "@fhara/runtime/functions";
import { v } from "@fhara/runtime/values";
import { CONTEXT_MEASURE_LIMIT, summarisedTurns } from "./lib/threadContext";
import { stripFileAttachments, threadMessagesDesc } from "./lib/threadMessages";
import { recordThreadContext } from "./lib/threadIndex";

/**
 * The turns a compaction summarizes: everything older than the newest window,
 * oldest first, clipped to what one summarizer call may read. `kept` is what
 * the summary leaves verbatim, and `summaryAt` is the newest turn it covers —
 * everything before that time is replaced for the next prompt.
 */
export const compactionInput = internalQuery({
  args: {
    projectId: v.id("projects"),
    taskId: v.optional(v.id("tasks")),
    conversationId: v.optional(v.id("conversations")),
  },
  handler: async (ctx, args) => {
    // A task thread's chat lives in the conversation the task was started
    // from; the caller does not have to know which one that is.
    const task = args.taskId ? await ctx.db.get(args.taskId) : null;
    const conversationId = args.conversationId ?? task?.conversationId;
    const rows = await threadMessagesDesc(
      ctx,
      {
        ...(args.taskId ? { taskId: args.taskId } : {}),
        ...(conversationId ? { conversationId } : {}),
      },
      CONTEXT_MEASURE_LIMIT
    );
    // The thread's own turns, oldest first, with the same membership rule the
    // prompt uses: a thread turn keeps its task bubbles, a chat turn drops them.
    const thread = rows
      .filter((m) => m.projectId === args.projectId)
      .filter((m) => Boolean(args.taskId) || !m.taskId)
      .reverse()
      .map((m) => ({
        authorType: m.authorType,
        content: stripFileAttachments(m.content),
        at: m._creationTime,
      }));
    const summarised = summarisedTurns(thread);
    if (summarised.length === 0) return { turns: [], kept: [], summaryAt: 0 };
    const start = thread.indexOf(summarised[0]);
    const kept = thread.slice(start + summarised.length);
    return {
      turns: summarised.map((t) => ({ authorType: t.authorType, content: t.content })),
      // The turns the compaction leaves verbatim: the gauge counts them too.
      kept: kept.map((t) => t.content),
      summaryAt: summarised[summarised.length - 1].at,
    };
  },
});

/** Record a thread's context gauge, and the summary a compaction wrote. */
export const record = internalMutation({
  args: {
    taskId: v.optional(v.id("tasks")),
    conversationId: v.optional(v.id("conversations")),
    tokens: v.optional(v.number()),
    summary: v.optional(v.string()),
    summaryAt: v.optional(v.number()),
    summaryMessages: v.optional(v.number()),
  },
  handler: async (ctx, args): Promise<boolean> =>
    await recordThreadContext(
      ctx,
      {
        ...(args.taskId ? { taskId: args.taskId } : {}),
        ...(args.conversationId ? { conversationId: args.conversationId } : {}),
      },
      {
        ...(args.tokens !== undefined ? { tokens: args.tokens } : {}),
        ...(args.summary !== undefined ? { summary: args.summary } : {}),
        ...(args.summaryAt !== undefined ? { summaryAt: args.summaryAt } : {}),
        ...(args.summaryMessages !== undefined ? { summaryMessages: args.summaryMessages } : {}),
      }
    ),
});
