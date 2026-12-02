import type { Doc, Id } from "@fhara/runtime/data";
import type { MutationCtx } from "@fhara/runtime/functions";

/**
 * Deleting a thread: the one place that removes a task's rows. Both entry
 * points use it (`tasks.remove`, `threads.remove`), so there is no second
 * deleter that could miss a table or leave a half-deleted thread behind.
 *
 * A thread is only deletable when no run is live: a running task or a task a
 * worker is resuming both read as "live", and deleting either would pull the
 * rows out from under work that is still writing to them. Archiving is the
 * reversible option for those.
 */

/** A worker currently holds an unexpired lease on the task (e.g. resuming it). */
export function holdsLiveLease(task: Pick<Doc<"tasks">, "workerId" | "leaseExpiresAt">): boolean {
  return Boolean(task.workerId) && (task.leaseExpiresAt ?? 0) > Date.now();
}

/** Why this task thread cannot be deleted, or null when it can. */
export function taskThreadDeleteRefusal(
  task: Pick<Doc<"tasks">, "status" | "workerId" | "leaseExpiresAt">
): string | null {
  if (task.status === "running") return "A running thread cannot be deleted. Stop it first.";
  if (holdsLiveLease(task)) return "A worker is resuming this thread; cancel it first.";
  return null;
}

/** Tables a task owns one row per `taskId` in. */
const TASK_TABLES = [
  "messages",
  "approvals",
  "taskEvents",
  "fileChanges",
  "subtasks",
  "executions",
  "evaluations",
  "plans",
  "taskContexts",
  "taskBriefs",
  "agentEvents",
  "delegations",
  "lifecycleHistory",
  "taskPushes",
  "subtaskLive",
] as const;

/**
 * Delete a task thread and everything the task owns, then the task itself.
 * The caller has already checked access and `taskThreadDeleteRefusal`; this
 * only writes, in the caller's transaction, so the whole thread goes or none
 * of it does.
 */
export async function removeTaskThread(ctx: MutationCtx, task: Doc<"tasks">): Promise<void> {
  const taskId: Id<"tasks"> = task._id;
  // A task is its own thread: a chat it was started in is another thread with
  // its own row (`threads.remove` on that conversation deletes it), so deleting
  // the task leaves the chat and its history alone.
  const deleteByTask = async (table: (typeof TASK_TABLES)[number]) => {
    const records = await ctx.db
      .query(table)
      .withIndex("by_task", (q) => q.eq("taskId", taskId))
      .collect();
    for (const record of records) await ctx.db.delete(record._id);
  };
  for (const table of TASK_TABLES) await deleteByTask(table);

  // Post-push feedback loop: the task's PR reactions and notifications.
  for (const status of ["open", "resolved"] as const) {
    const notes = await ctx.db
      .query("notifications")
      .withIndex("by_task_and_status", (q) => q.eq("taskId", taskId).eq("status", status))
      .collect();
    for (const note of notes) await ctx.db.delete(note._id);
  }
  const reactions = await ctx.db
    .query("prReactions")
    .withIndex("by_owner_task", (q) => q.eq("ownerTaskId", taskId))
    .collect();
  for (const reaction of reactions) await ctx.db.delete(reaction._id);

  // Nothing syncs the thread row after the task is gone; take it with us.
  const threadRow = await ctx.db
    .query("threadIndex")
    .withIndex("by_task", (q) => q.eq("taskId", taskId))
    .unique();
  if (threadRow) await ctx.db.delete(threadRow._id);
  await ctx.db.delete(taskId);
}
