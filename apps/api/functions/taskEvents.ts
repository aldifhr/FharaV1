import { mutation, query } from "@fhara/runtime/functions";
import type { QueryCtx } from "@fhara/runtime/functions";
import type { Doc, Id } from "@fhara/runtime/data";
import { v } from "@fhara/runtime/values";
import { paginationOptsValidator } from "@fhara/runtime/server";
import { decideResume, replayEncodedBytes, RESUME_MAX_REPLAY_EVENTS } from "./lib/eventResume";
import { assertProjectAccess, getAccessibleConversation, getVisibleTask, visibleProjectIds } from "./lib/authz";
import { pageSize } from "./lib/historyPaging";
import { threadTaskRows } from "./lib/threadTaskRows";

export const listAll = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    // Only events of projects the caller may see (core H5).
    const visible = await visibleProjectIds(ctx);
    const rows = await ctx.db
      .query("taskEvents")
      .order("desc")
      .take(Math.min(Math.max(args.limit ?? 200, 1), 500));
    return rows.filter((row) => visible.has(row.projectId as string));
  },
});

export const listByProject = query({
  args: { projectId: v.id("projects"), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    await assertProjectAccess(ctx, args.projectId);
    return await ctx.db
      .query("taskEvents")
      .withIndex("by_project", (q) => q.eq("projectId", args.projectId))
      .order("desc")
      .take(Math.min(Math.max(args.limit ?? 200, 1), 500));
  },
});

const CLEAR_BATCH = 200;

export const clearByProject = mutation({
  args: { projectId: v.id("projects") },
  handler: async (ctx, args) => {
    await assertProjectAccess(ctx, args.projectId);
    const rows = await ctx.db
      .query("taskEvents")
      .withIndex("by_project", (q) => q.eq("projectId", args.projectId))
      .order("desc")
      .take(CLEAR_BATCH);
    for (const row of rows) await ctx.db.delete(row._id);
    return { deleted: rows.length, more: rows.length === CLEAR_BATCH };
  },
});

/** Newest-window size bounds for per-task event reads. */
export const TASK_EVENT_WINDOW_DEFAULT = 500;
export const TASK_EVENT_WINDOW_MAX = 1000;

function windowSize(limit: number | undefined): number {
  return Math.min(Math.max(Math.floor(limit ?? TASK_EVENT_WINDOW_DEFAULT), 1), TASK_EVENT_WINDOW_MAX);
}

/**
 * Snapshot: the newest `limit` events of a task, returned oldest-first, plus
 * the sequence it was taken at (t3code idea #3, snapshot + cursor). It used
 * to return the *oldest* 500, so long tasks stopped showing new events.
 * Order follows `by_task_and_sequence`: legacy rows without a sequence come
 * first by creation time, then numbered rows by sequence.
 */
export const listByTask = query({
  args: { taskId: v.id("tasks"), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const task = await getVisibleTask(ctx, args.taskId);
    if (!task) return [];
    const rows = await ctx.db
      .query("taskEvents")
      .withIndex("by_task_and_sequence", (q) => q.eq("taskId", args.taskId))
      .order("desc")
      .take(windowSize(args.limit));
    return rows.reverse();
  },
});

/**
 * Older history, newest page first (cursor paging over the same index), for
 * "load earlier" on long tasks. Each page is returned newest-first as FharaRuntime
 * paginates; callers reverse after merging.
 */
export const pageByTask = query({
  args: { taskId: v.id("tasks"), paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    const task = await getVisibleTask(ctx, args.taskId);
    if (!task) return { page: [], isDone: true, continueCursor: "" };
    return await ctx.db
      .query("taskEvents")
      .withIndex("by_task_and_sequence", (q) => q.eq("taskId", args.taskId))
      .order("desc")
      .paginate(args.paginationOpts);
  },
});

/**
 * Reconnect: events after `afterSequence`, or a fresh snapshot when the gap
 * is too large to replay (decideResume, adapted from t3code's
 * decideThreadResume; see lib/eventResume.ts).
 */
export const sinceByTask = query({
  args: { taskId: v.id("tasks"), afterSequence: v.number(), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const task = await getVisibleTask(ctx, args.taskId);
    if (!task) return { mode: "snapshot" as const, events: [], highWater: 0 };
    const newest = await ctx.db
      .query("taskEvents")
      .withIndex("by_task_and_sequence", (q) => q.eq("taskId", args.taskId))
      .order("desc")
      .first();
    const high = typeof newest?.sequence === "number" ? newest.sequence : 0;
    const replay = await ctx.db
      .query("taskEvents")
      .withIndex("by_task_and_sequence", (q) => q.eq("taskId", args.taskId).gt("sequence", args.afterSequence))
      .order("asc")
      .take(RESUME_MAX_REPLAY_EVENTS + 1);
    const plan = decideResume({
      afterSequence: args.afterSequence,
      highWater: high,
      replayEventCount: replay.length,
      replayEncodedBytes: replayEncodedBytes(replay),
    });
    if (plan.mode === "replay") return { mode: "replay" as const, events: replay, highWater: high };
    const rows = await ctx.db
      .query("taskEvents")
      .withIndex("by_task_and_sequence", (q) => q.eq("taskId", args.taskId))
      .order("desc")
      .take(windowSize(args.limit));
    return { mode: "snapshot" as const, events: rows.reverse(), highWater: high };
  },
});

/**
 * Cursor page for "load earlier" on long tasks (D12): events with a
 * sequence below `beforeSequence`, oldest first. The cursor is the oldest
 * sequence the client holds; `hasMore` says older rows remain. Legacy rows
 * without a sequence sort before every numbered row on this index, so they
 * arrive on the last page.
 */
export const pageEarlier = query({
  args: { taskId: v.id("tasks"), beforeSequence: v.number(), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const task = await getVisibleTask(ctx, args.taskId);
    if (!task) return { rows: [], hasMore: false };
    const size = pageSize(args.limit);
    const taken = await ctx.db
      .query("taskEvents")
      .withIndex("by_task_and_sequence", (q) => q.eq("taskId", args.taskId).lt("sequence", args.beforeSequence))
      .order("desc")
      .take(size + 1);
    return { rows: taken.slice(0, size).reverse(), hasMore: taken.length > size };
  },
});


/** Events one task contributes to a thread read (bounded per task). */
const THREAD_EVENT_SLICE = 50;

/** One task's newest events, newest first (the shared bounded read). */
async function readTaskEvents(
  ctx: QueryCtx,
  taskId: Id<"tasks">,
  limit: number
): Promise<Doc<"taskEvents">[]> {
  return await ctx.db
    .query("taskEvents")
    .withIndex("by_task_and_sequence", (q) => q.eq("taskId", taskId))
    .order("desc")
    .take(limit);
}

/**
 * The newest events of one thread: the events of the tasks this thread
 * started, newest first. A thread's browser and error banners read its own
 * work, never another thread's events.
 */
export const listByConversation = query({
  args: { conversationId: v.id("conversations"), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    await getAccessibleConversation(ctx, args.conversationId);
    const tasks = await threadTaskRows(ctx, args.conversationId);
    const size = windowSize(args.limit);
    const rows: Doc<"taskEvents">[] = [];
    for (const task of tasks) {
      rows.push(...(await readTaskEvents(ctx, task._id, Math.min(size, THREAD_EVENT_SLICE))));
    }
    rows.sort((a, b) => b._creationTime - a._creationTime);
    return rows.slice(0, size);
  },
});
