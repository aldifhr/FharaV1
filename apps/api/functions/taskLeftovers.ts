/**
 * "Still open" for one task: the rows lib/taskLeftovers.ts derives, read from
 * what Fhara already records (its question, its approvals, its file changes, its
 * subtasks and its pushes). Read-only: no status change, no event, and it never
 * gates `done` — a task may end on purpose with work still open.
 */
import { query } from "@fhara/runtime/functions";
import { v } from "@fhara/runtime/values";
import { getVisibleTask } from "./lib/authz";
import {
  taskLeftoversForTask,
  type TaskLeftoverKind,
  type TaskLeftoverLevel,
} from "./lib/taskLeftovers";

/** Bounded reads: a task has a handful of each, the run page carries the full log. */
const APPROVAL_LIMIT = 50;
const FILE_CHANGE_LIMIT = 500;
const SUBTASK_LIMIT = 200;
const PUSH_LIMIT = 50;

export interface TaskLeftoverItem {
  kind: TaskLeftoverKind;
  level: TaskLeftoverLevel;
  /** The row's one line: what is left. */
  text: string;
  /** The paths, branch, PR facts or question behind it. */
  detail: string | null;
}

export interface TaskLeftovers {
  taskId: string;
  /** The task's status, so the card says what it is reading about. */
  status: string;
  /** Blocking rows first, capped by lib/taskLeftovers.ts. */
  items: TaskLeftoverItem[];
  /** Rows the records show are not finished. */
  blocking: number;
  /** Worth knowing: a running fix or child task, an open PR that waits on nobody. */
  info: number;
  /** True when nothing blocks; a task with no rows at all is clean too. */
  clean: boolean;
}

/** The files an approval row names (`apply_changes` writes its `filePaths`). */
function filePathsOf(payload: unknown): string[] {
  const record = payload as { filePaths?: unknown } | null;
  return Array.isArray(record?.filePaths)
    ? record.filePaths.filter((path): path is string => typeof path === "string")
    : [];
}

export const forTask = query({
  args: { taskId: v.id("tasks") },
  handler: async (ctx, args): Promise<TaskLeftovers | null> => {
    const task = await getVisibleTask(ctx, args.taskId);
    if (!task) return null;
    const approvals = await ctx.db
      .query("approvals")
      .withIndex("by_task", (q) => q.eq("taskId", args.taskId))
      .take(APPROVAL_LIMIT);
    const fileChanges = await ctx.db
      .query("fileChanges")
      .withIndex("by_task", (q) => q.eq("taskId", args.taskId))
      .take(FILE_CHANGE_LIMIT);
    const subtasks = await ctx.db
      .query("subtasks")
      .withIndex("by_task", (q) => q.eq("taskId", args.taskId))
      .take(SUBTASK_LIMIT);
    // Oldest first: the newest row is what the branch is doing now.
    const pushes = await ctx.db
      .query("taskPushes")
      .withIndex("by_task", (q) => q.eq("taskId", args.taskId))
      .order("asc")
      .take(PUSH_LIMIT);

    const summary = taskLeftoversForTask({
      status: task.status,
      pendingQuestion: task.pendingQuestion ?? null,
      approvals: approvals.map((row) => ({
        kind: row.kind,
        status: row.status,
        filePaths: filePathsOf(row.payload),
      })),
      fileChanges: fileChanges.map((row) => ({
        filePath: row.filePath,
        approvedAt: row.approvedAt ?? null,
        appliedAt: row.appliedAt ?? null,
      })),
      subtasks: subtasks.map((row) => ({ key: row.key, status: row.status })),
      pushes: pushes.map((row) => ({
        branchName: row.branchName,
        status: row.status,
        prNumber: row.prNumber ?? null,
        prState: row.prState ?? null,
        ciState: row.ciState ?? null,
        reviewState: row.reviewState ?? null,
        error: row.error ?? null,
      })),
    });
    return {
      taskId: args.taskId,
      status: task.status,
      items: summary.rows.map((row) => ({
        kind: row.kind,
        level: row.level,
        text: row.label,
        detail: row.detail,
      })),
      blocking: summary.blocking,
      info: summary.rows.length - summary.blocking,
      clean: summary.blocking === 0,
    };
  },
});
