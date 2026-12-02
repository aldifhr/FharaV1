/**
 * Which rows the sidebar's thread list shows: a task's thread is work, not a
 * chat, so the list keeps the project's conversations and leaves the task's own
 * thread to the task board. Both keep `threads.list` order (newest activity
 * first, never re-sorted here), and the rule is unit tested
 * (tests/unit/threadGroups.test.mjs) so the list only renders what it returns.
 */

export type ThreadGroup = "tasks" | "threads";

/** Which list a thread row belongs to: a task's thread, or a conversation. */
export function threadGroupOf(row: { kind: string }): ThreadGroup {
  return row.kind === "task" ? "tasks" : "threads";
}

/** The rows of one list, in the order the thread index returned them. */
export function threadGroupRows<T extends { kind: string }>(rows: T[], group: ThreadGroup): T[] {
  return rows.filter((row) => threadGroupOf(row) === group);
}
