/**
 * The tasks one thread started. Every task records the conversation it was
 * dispatched from (`tasks.conversationId`), so a thread's work — its tasks,
 * their file changes and their events — is read through the thread instead of
 * a project-wide scan that mixes every thread together.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

/** Tasks one thread read considers. A single thread rarely starts more. */
export const THREAD_TASK_LIMIT = 50;

/** The thread's tasks, newest first (bounded). */
export async function threadTaskRows(
  ctx: QueryCtx,
  conversationId: Id<"conversations">,
  limit = THREAD_TASK_LIMIT
): Promise<Doc<"tasks">[]> {
  const size = Math.min(Math.max(Math.floor(limit ?? THREAD_TASK_LIMIT), 1), THREAD_TASK_LIMIT);
  return await ctx.db
    .query("tasks")
    .withIndex("by_conversation", (q) => q.eq("conversationId", conversationId))
    .order("desc")
    .take(size);
}
