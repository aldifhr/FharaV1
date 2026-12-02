/**
 * Thread lifecycle (thread workspace): the one state a thread row shows, derived
 * from what the backend already recorded — never a second status column.
 *
 * Pure TypeScript (no FharaRuntime, Node or DOM APIs), so the backend thread
 * list and the web sidebar read the same rule, and it is unit tested.
 *
 * The rule exists to keep the list honest:
 *  - `completed` is reachable only through `tasks.status = done`, which
 *    `orchestration.completeTask` sets after acceptance, the review/approval
 *    requirements and requirement coverage. An agent that stopped replying, a
 *    failed worker or a lapsed lease never reads `completed`.
 *  - `waiting_for_user` is a decision the user owns: an approval, a question,
 *    or a task the user paused. It is not "in progress".
 *  - `held` is a provider hold (offline, 429, quota, auth, repo): the run is
 *    parked waiting on something that is not the user.
 */

export type ThreadLifecycle =
  | "idle"
  | "in_progress"
  | "waiting_for_user"
  | "held"
  | "completed"
  | "failed"
  | "archived";

/** The `threadIndex` row fields the rule reads (nothing else). */
export interface ThreadLifecycleRow {
  kind?: string | undefined;
  /** The row's display word: `running`, `needs you`, `done`, `failed`, `held`, … */
  status: string;
  needsYou: boolean;
  archived?: boolean;
}

/** Lifecycle label shown in the thread list and the thread header. */
export const LIFECYCLE_LABEL: Record<ThreadLifecycle, string> = {
  idle: "Idle",
  in_progress: "In progress",
  waiting_for_user: "Waiting for you",
  held: "Held",
  completed: "Completed",
  failed: "Failed",
  archived: "Archived",
};

/**
 * The lifecycle of one thread row. `archived` wins: an archived thread keeps
 * the work it did, but the list shows it as archived, not as running.
 */
export function threadLifecycle(row: ThreadLifecycleRow): ThreadLifecycle {
  if (row.archived) return "archived";
  switch (row.status) {
    case "done":
      return "completed";
    case "failed":
    case "rejected":
    case "blocked":
    case "cancelled":
      return "failed";
    case "running":
    case "queued":
      return "in_progress";
    case "held":
      return "held";
    case "needs you":
    case "paused":
      return "waiting_for_user";
    default:
      // A conversation with nothing running is idle, not "in progress": an
      // empty chat must not look like work in flight.
      return row.needsYou ? "waiting_for_user" : "idle";
  }
}

/**
 * Review Required: a review or QA pass of this thread is parked on the user
 * (`subtasks.status = waiting_approval`). The thread header shows it before
 * the coarse lifecycle so an approval inside a running task is not hidden.
 */
export function reviewRequired(
  subtasks: ReadonlyArray<{ kind: string; status: string }> | undefined
): boolean {
  return (subtasks ?? []).some(
    (subtask) =>
      (subtask.kind === "review" || subtask.kind === "qa") && subtask.status === "waiting_approval"
  );
}
