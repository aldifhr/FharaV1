/**
 * "Still open" for a task (GAP-THREADBEAR.MD, item 1): what a task leaves
 * behind once its run is over — a question the team is waiting on, an approval, a
 * file change that never landed, a push, an open pull request, a step that never
 * finished. The task thread shows the list before the user closes it, so a
 * finished task never reads as clean when something is still outstanding.
 *
 * Pure TypeScript (no runtime, Node or DOM APIs), so the backend read and an
 * ad-hoc check share one rule.
 *
 * Read-only by design. This never gates `done` (a task may end on purpose with
 * work still open) and never changes a task's status; it only reports what the
 * rows already say. Everything here is derived from data Fhara recorded, so no
 * provider call and no `git` is involved.
 *
 * A changed file is only leftover work once the task's run is over. While the
 * task runs, its staged files are what the apply gate will ask about; after it
 * ends, `orchestration.requestApproval` refuses a terminal task, so no
 * approval can be raised for them any more and they are reported as never
 * landing rather than as a decision the user still owes. A file that the apply
 * approval named is settled by that approval, and a file that was applied has
 * landed whatever else the row says.
 */

export type TaskLeftoverKind =
  | "answer"
  | "approval"
  | "file_change"
  | "push"
  | "pull_request"
  | "subtask";
export type TaskLeftoverLevel = "blocking" | "info";

export interface TaskLeftoverRow {
  /** Stable key: one row per kind of leftover work. */
  id: string;
  kind: TaskLeftoverKind;
  level: TaskLeftoverLevel;
  /** What is left, in one line. */
  label: string;
  /** The paths, branch, PR facts or question behind it. */
  detail: string | null;
}

export interface TaskLeftoverSummary {
  rows: TaskLeftoverRow[];
  /** Rows that need the user before the thread is safe to close. */
  blocking: number;
  /** One line above the rows; the empty case reads "Nothing is open". */
  headline: string;
}

/** Rows kept: this is a summary, the run page carries the full log. */
const MAX_ROWS = 8;
/** Paths named in a file-change row before the rest is counted. */
const MAX_PATHS = 3;
const MAX_TEXT = 160;

export interface TaskLeftoverInput {
  /** `tasks.status`. */
  status: string;
  /** `tasks.pendingQuestion`, set while the task is `waiting_input`. */
  pendingQuestion?: string | null;
  /** `approvals` rows; an `apply_changes` row names the files it applies. */
  approvals: ReadonlyArray<{ kind: string; status: string; filePaths?: readonly string[] }>;
  fileChanges: ReadonlyArray<{ filePath: string; approvedAt?: number | null; appliedAt?: number | null }>;
  subtasks: ReadonlyArray<{ key: string; status: string }>;
  /** `taskPushes` rows of this task, oldest first. */
  pushes: ReadonlyArray<{
    branchName: string;
    status: string;
    prNumber?: number | null;
    prState?: string | null;
    ciState?: string | null;
    reviewState?: string | null;
    error?: string | null;
  }>;
}

/** Task statuses after which nothing else will move on its own. */
const TERMINAL_STATUSES = new Set(["done", "failed", "rejected", "blocked", "cancelled"]);
/** Subtask statuses that still read as "will move". */
const UNFINISHED_STATUSES = new Set(["pending", "ready", "running", "waiting_approval"]);
/** Subtask statuses that read as actively running right now. */
const RUNNING_STATUSES = new Set(["running", "waiting_approval"]);

function cut(text: string, max = MAX_TEXT): string {
  const trimmed = text.trim();
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max - 1)}…`;
}

function plural(count: number, one: string, many: string): string {
  return count === 1 ? `1 ${one}` : `${count} ${many}`;
}

/** One row per path: a file written twice is still one file. */
function distinctPaths(files: ReadonlyArray<{ filePath: string }>): string[] {
  const seen = new Set<string>();
  const paths: string[] = [];
  for (const file of files) {
    if (seen.has(file.filePath)) continue;
    seen.add(file.filePath);
    paths.push(file.filePath);
  }
  return paths;
}

function joinPaths(paths: string[]): string | null {
  if (paths.length === 0) return null;
  const shown = paths.slice(0, MAX_PATHS).join(", ");
  const rest = paths.length - MAX_PATHS;
  return rest > 0 ? `${shown} +${rest} more` : shown;
}

function levelRank(level: TaskLeftoverLevel): number {
  return level === "blocking" ? 0 : 1;
}

/**
 * The leftover work of one task, blocking rows first. An empty list means the run
 * left nothing behind that Fhara can see.
 */
export function taskLeftoversForTask(input: TaskLeftoverInput): TaskLeftoverSummary {
  const rows: TaskLeftoverRow[] = [];
  const terminal = TERMINAL_STATUSES.has(input.status);

  const question = (input.pendingQuestion ?? "").trim();
  if (input.status === "waiting_input" && question) {
    rows.push({
      id: "answer",
      kind: "answer",
      level: "blocking",
      label: "The team is waiting on your answer",
      detail: cut(question),
    });
  }

  const waiting = input.approvals.filter((approval) => approval.status === "pending");
  if (waiting.length > 0) {
    const kinds = [...new Set(waiting.map((approval) => approval.kind))].sort();
    rows.push({
      id: "approval",
      kind: "approval",
      level: "blocking",
      label: waiting.length === 1 ? "1 approval waits on you" : `${waiting.length} approvals wait on you`,
      detail: kinds.length > 0 ? `Waiting for your decision: ${kinds.join(", ")}` : null,
    });
  }

  // Which files the apply gate settled, and which it still names: an approval
  // row carries its own `filePaths`, so a decided approval settles exactly the
  // files the user was shown.
  const approvedPaths = new Set<string>();
  const awaitingPaths = new Set<string>();
  for (const approval of input.approvals) {
    if (approval.kind !== "apply_changes") continue;
    const paths = approval.filePaths ?? [];
    if (approval.status === "approved") for (const path of paths) approvedPaths.add(path);
    else if (approval.status === "pending") for (const path of paths) awaitingPaths.add(path);
  }
  // A file the pending approval names is that row's business: the user's next
  // click is the approval, so it must not also read as a second decision here.
  const staged = input.fileChanges.filter(
    (file) => file.appliedAt == null && !awaitingPaths.has(file.filePath),
  );
  const isApproved = (file: { filePath: string; approvedAt?: number | null }) =>
    file.approvedAt != null || approvedPaths.has(file.filePath);
  // Steps only count once the task ended (see below): while a run is live its
  // staged files are about to reach the apply gate, and a landed file is done.
  if (terminal) {
    const unapproved = distinctPaths(staged.filter((file) => !isApproved(file)));
    if (unapproved.length > 0) {
      rows.push({
        id: "file_change:approval",
        kind: "file_change",
        level: "info",
        label: `${plural(unapproved.length, "changed file", "changed files")} never landed`,
        detail: joinPaths(unapproved),
      });
    }
    const unapplied = distinctPaths(staged.filter(isApproved));
    if (unapplied.length > 0) {
      rows.push({
        id: "file_change:apply",
        kind: "file_change",
        level: "blocking",
        label: `${plural(unapplied.length, "approved file", "approved files")} never applied`,
        detail: joinPaths(unapplied),
      });
    }
  }

  // The newest push row is what the branch is doing; an older `ready` row that a
  // later push superseded is history, not leftover work.
  const lastPush = input.pushes[input.pushes.length - 1];
  if (lastPush) {
    if (lastPush.status === "ready") {
      rows.push({
        id: "push:ready",
        kind: "push",
        level: "blocking",
        label: "The branch is committed but not pushed",
        detail: lastPush.branchName,
      });
    } else if (lastPush.status === "requested" || lastPush.status === "pushing") {
      rows.push({
        id: "push:flight",
        kind: "push",
        level: "info",
        label: "A push is in flight",
        detail: lastPush.branchName,
      });
    } else if (lastPush.status === "failed") {
      rows.push({
        id: "push:failed",
        kind: "push",
        level: "blocking",
        label: "The last push failed",
        detail: lastPush.error ? cut(lastPush.error) : lastPush.branchName,
      });
    }
  }

  // The newest row that names a pull request carries its facts; a merged or
  // closed PR is not open work any more.
  let pullRequest: TaskLeftoverInput["pushes"][number] | null = null;
  for (let index = input.pushes.length - 1; index >= 0; index -= 1) {
    const push = input.pushes[index];
    if (push && push.prNumber != null) {
      pullRequest = push;
      break;
    }
  }
  if (pullRequest && pullRequest.prNumber != null) {
    const state = pullRequest.prState ?? "open";
    if (state === "open" || state === "draft") {
      const facts: string[] = [];
      if (pullRequest.ciState === "failed") facts.push("CI failed");
      else if (pullRequest.ciState === "pending") facts.push("CI is running");
      if (pullRequest.reviewState === "changes_requested") facts.push("changes were requested");
      else if (pullRequest.reviewState === "approved") facts.push("review approved");
      const needsYou = pullRequest.ciState === "failed" || pullRequest.reviewState === "changes_requested";
      rows.push({
        id: "pull_request",
        kind: "pull_request",
        level: needsYou ? "blocking" : "info",
        label:
          state === "draft"
            ? `Pull request #${pullRequest.prNumber} is a draft`
            : `Pull request #${pullRequest.prNumber} is still open`,
        detail: facts.length > 0 ? facts.join(" · ") : null,
      });
    }
  }

  // Steps only count once the task itself ended: while a task runs, its steps are
  // supposed to be in flight, so reporting them would be noise.
  if (terminal) {
    const unfinished = input.subtasks.filter((subtask) => UNFINISHED_STATUSES.has(subtask.status));
    if (unfinished.length > 0) {
      const running = unfinished.filter((subtask) => RUNNING_STATUSES.has(subtask.status)).length;
      rows.push({
        id: "subtask",
        kind: "subtask",
        level: "blocking",
        label: `${plural(unfinished.length, "step", "steps")} never finished`,
        detail:
          running > 0
            ? `${plural(running, "step", "steps")} still read as running`
            : unfinished
                .slice(0, MAX_PATHS)
                .map((subtask) => subtask.key)
                .join(", "),
      });
    }
  }

  // Blocking rows first; `Array.prototype.sort` is stable, so the order each rule
  // pushed its row in survives.
  const kept = rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => levelRank(a.row.level) - levelRank(b.row.level) || a.index - b.index)
    .map((entry) => entry.row)
    .slice(0, MAX_ROWS);
  const blocking = kept.filter((row) => row.level === "blocking").length;

  return { rows: kept, blocking, headline: taskLeftoverHeadline(kept.length, blocking) };
}

/** One line above the rows: how much is left and whether any of it is yours. */
export function taskLeftoverHeadline(count: number, blocking: number): string {
  if (count === 0) return "Nothing is open";
  const total = `${count} still open`;
  if (blocking === 0) return `${total} · nothing needs you`;
  return `${total} · ${blocking} need${blocking === 1 ? "s" : ""} you`;
}
