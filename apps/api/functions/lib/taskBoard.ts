/**
 * The project's task board: how a task's recorded state reads as one column,
 * and what its subtasks and file changes add up to.
 *
 * Derived, never stored (the same rule `threadLifecycle` follows for threads):
 * `tasks.status` stays the execution word the orchestrator, the worker and the
 * DAG scheduler use, so the board can never disagree with them. The board adds
 * only the reading of it — plus the facts a person needs: who has it, what it
 * waits on, what changed and what QA evidence exists.
 *
 * Pure TypeScript (no FharaRuntime, no DOM), so the board query and the web
 * board read one rule and it is unit tested.
 */

/** The columns of the board, left to right: what waits, what runs, what needs you, what ended. */
export type TaskBoardColumn =
  | "pending"
  | "ready"
  | "running"
  | "in_review"
  | "blocked"
  | "completed"
  | "failed"
  | "cancelled";

export const BOARD_COLUMN_ORDER: readonly TaskBoardColumn[] = [
  "pending",
  "ready",
  "running",
  "in_review",
  "blocked",
  "completed",
  "failed",
  "cancelled",
];

export const BOARD_COLUMN_LABEL: Record<TaskBoardColumn, string> = {
  pending: "Pending",
  ready: "Ready",
  running: "Running",
  in_review: "In review",
  blocked: "Blocked",
  completed: "Completed",
  failed: "Failed",
  cancelled: "Cancelled",
};

/** Columns that want the user: an approval, a question, or something blocking the run. */
export function boardColumnNeedsYou(column: TaskBoardColumn): boolean {
  return column === "in_review" || column === "blocked";
}

/** The user's ordering of waiting work. It never reorders the plan's DAG. */
export type TaskPriority = "low" | "normal" | "high" | "urgent";

export const TASK_PRIORITY_ORDER: readonly TaskPriority[] = ["low", "normal", "high", "urgent"];

export interface TaskBoardColumnInput {
  /** `tasks.status`. */
  status: string;
  /** Queued behind the project's queue ceiling, not dispatchable yet. */
  queueHeld?: boolean;
  /** `tasks.pausedBy`: "user" is a pause, "held" is the provider (offline, 429, quota, auth). */
  pausedBy?: string;
  /** `tasks.phase`: the sprint phase the task is in. */
  phase?: string;
  /** A review or QA pass of this task is parked on the user (`waiting_approval`). */
  needsReview?: boolean;
}

/**
 * One column per task. A finished task never reads as work in flight; a paused
 * task waits on the user (Pending) while a provider hold is a real blocker; an
 * approval, a question or a review pass parked on the user is In review.
 */
export function taskBoardColumn(task: TaskBoardColumnInput): TaskBoardColumn {
  switch (task.status) {
    case "done":
      return "completed";
    case "failed":
    case "rejected":
      return "failed";
    case "cancelled":
      return "cancelled";
    case "blocked":
      return "blocked";
    case "paused":
      return task.pausedBy === "held" ? "blocked" : "pending";
    case "needs_approval":
    case "waiting_input":
      return "in_review";
    case "running":
      return task.needsReview || task.phase === "review" || task.phase === "verification" ? "in_review" : "running";
    case "queued":
      return task.queueHeld ? "pending" : "ready";
    default:
      return "pending";
  }
}

export interface BoardProgress {
  done: number;
  total: number;
  failed: number;
  running: number;
}

/** How far the task's own DAG got: skills that finished, failed or are running. */
export function boardProgress(subtasks: ReadonlyArray<{ status: string }>): BoardProgress {
  const progress: BoardProgress = { done: 0, total: subtasks.length, failed: 0, running: 0 };
  for (const subtask of subtasks) {
    if (subtask.status === "completed" || subtask.status === "skipped") progress.done += 1;
    else if (subtask.status === "failed") progress.failed += 1;
    else if (subtask.status === "running") progress.running += 1;
  }
  return progress;
}

export interface BoardEvidence {
  /** Distinct files the task changed (a fix round may restage one). */
  changedFiles: number;
  /** The first few paths, so a card can name what changed. */
  files: string[];
  qaTotal: number;
  /** QA passes that finished and were not rejected — the only proof of a passed gate. */
  qaPassed: number;
}

/** Changed files and QA evidence for one task, from the rows the run already wrote. */
export function boardEvidence(input: {
  changedPaths: readonly string[];
  qa: ReadonlyArray<{ status: string; acceptanceStatus?: string | null }>;
  /** How many paths ride along with the count (default 5). */
  shown?: number;
}): BoardEvidence {
  const seen = new Set<string>();
  const files: string[] = [];
  const shown = Math.max(0, input.shown ?? 5);
  for (const raw of input.changedPaths) {
    const path = raw.trim();
    if (!path || seen.has(path)) continue;
    seen.add(path);
    if (files.length < shown) files.push(path);
  }
  const qaPassed = input.qa.filter(
    (run) => run.status === "completed" && run.acceptanceStatus !== "rejected"
  ).length;
  return { changedFiles: seen.size, files, qaTotal: input.qa.length, qaPassed };
}
