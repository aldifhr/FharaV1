import {
  BOARD_COLUMN_LABEL,
  BOARD_COLUMN_ORDER,
  TASK_PRIORITY_ORDER,
  boardColumnNeedsYou,
  type TaskBoardColumn,
  type TaskPriority,
} from "@/api/functions/lib/taskBoard";
import { threadPath } from "./threadTree";

/**
 * The project's task board as the UI reads it: one `taskBoard.board` row, the
 * columns in order, the overview counts and the two lines a card shows.
 *
 * Pure on purpose (unit tested in tests/unit/taskBoardModel.test.mjs): the
 * column rule and its labels belong to the backend
 * (`apps/api/functions/lib/taskBoard.ts`), so the board cannot invent a state
 * the recorded task does not have.
 */

export type BoardPriority = TaskPriority;

export type BoardTask = {
  id: string;
  title: string;
  /** What was asked, as the composer recorded it. */
  description: string;
  column: TaskBoardColumn;
  /** The execution word itself (`tasks.status`). */
  status: string;
  priority: BoardPriority;
  phase: string | null;
  assigned: Array<{ id: string; name: string; role: string | null; avatarParams?: unknown }>;
  /** The thread this task is discussed in. */
  thread: { conversationId: string | null; taskId: string };
  parentTaskId: string | null;
  /** Acceptance criteria the plan extracted from the request. */
  requirements: Array<{ id: string; text: string }>;
  progress: { done: number; total: number; failed: number; running: number };
  evidence: { changedFiles: number; files: string[]; qaTotal: number; qaPassed: number };
  error: string | null;
  blockedReason: string | null;
  warning: string | null;
  dueAt: number | null;
  sprint: number | null;
  createdAt: number;
  updatedAt: number;
};

export type BoardView = "board" | "list";

/** Every column of the board, in the backend's order and with its labels. */
const BOARD_COLUMNS = BOARD_COLUMN_ORDER.map((id) => ({
  id,
  label: BOARD_COLUMN_LABEL[id],
  wantsYou: boardColumnNeedsYou(id),
}));

/** What wants the user first, then the newest activity; the plan's order is the scheduler's. */
export function boardOrder(a: BoardTask, b: BoardTask): number {
  const wantsYou = Number(boardColumnNeedsYou(b.column)) - Number(boardColumnNeedsYou(a.column));
  if (wantsYou !== 0) return wantsYou;
  return b.updatedAt - a.updatedAt;
}

export type BoardGroup = { id: TaskBoardColumn; label: string; wantsYou: boolean; rows: BoardTask[] };

/** Every column, in order, with its rows; an empty column still shows (the board is a place). */
export function groupBoard(tasks: readonly BoardTask[] | undefined): BoardGroup[] {
  const rows = tasks ?? [];
  return BOARD_COLUMNS.map((column) => ({
    ...column,
    rows: rows.filter((task) => task.column === column.id).sort(boardOrder),
  }));
}

export interface BoardSummary {
  total: number;
  /** Queued, ready or running: work in flight. */
  active: number;
  needsYou: number;
  completed: number;
  failed: number;
  qaPassed: number;
  qaTotal: number;
  stepsDone: number;
  stepsTotal: number;
}

/** The overview strip: one pass over the rows, no second source of truth. */
export function boardSummary(tasks: readonly BoardTask[] | undefined): BoardSummary {
  const summary: BoardSummary = {
    total: 0,
    active: 0,
    needsYou: 0,
    completed: 0,
    failed: 0,
    qaPassed: 0,
    qaTotal: 0,
    stepsDone: 0,
    stepsTotal: 0,
  };
  for (const task of tasks ?? []) {
    summary.total += 1;
    if (task.column === "pending" || task.column === "ready" || task.column === "running") summary.active += 1;
    if (boardColumnNeedsYou(task.column)) summary.needsYou += 1;
    if (task.column === "completed") summary.completed += 1;
    if (task.column === "failed") summary.failed += 1;
    summary.qaPassed += task.evidence.qaPassed;
    summary.qaTotal += task.evidence.qaTotal;
    summary.stepsDone += task.progress.done;
    summary.stepsTotal += task.progress.total;
  }
  return summary;
}

/**
 * Where a task's work is discussed: the task's own thread, at the address the
 * workspace already knows. A task started in a chat opens as the task, not as
 * the chat it was asked in (that chat has its own row in the sidebar).
 */
export function boardTaskHref(projectId: string, task: Pick<BoardTask, "id" | "thread">): string {
  return threadPath(projectId, { taskId: task.id, conversationId: null });
}

/**
 * Statuses that still accept a new assignment (the backend refuses the rest):
 * the same set as `taskBoard.assign`, so a disabled control and a refusal say
 * the same thing.
 */
const REASSIGNABLE = new Set(["queued", "paused", "needs_approval", "waiting_input"]);

export function canReassign(task: Pick<BoardTask, "status">): boolean {
  return REASSIGNABLE.has(task.status);
}

/** "3 steps" / "2/5 steps" — how far the task's own DAG got. */
export function progressLine(task: Pick<BoardTask, "progress">): string {
  const { done, total, failed } = task.progress;
  if (total === 0) return "No steps yet";
  const failedPart = failed > 0 ? ` · ${failed} failed` : "";
  return `${done}/${total} steps${failedPart}`;
}

/** "3 files · QA 1/1" — the evidence a card carries, never a claim of a passed gate. */
export function evidenceLine(task: Pick<BoardTask, "evidence">): string {
  const { changedFiles, qaPassed, qaTotal } = task.evidence;
  const files = changedFiles === 0 ? "No files yet" : `${changedFiles} ${changedFiles === 1 ? "file" : "files"}`;
  const qa = qaTotal === 0 ? "no QA yet" : `QA ${qaPassed}/${qaTotal}`;
  return `${files} · ${qa}`;
}

/** Priority labels are UI copy; the order is the backend's one list. */
export const PRIORITY_LABEL: Record<BoardPriority, string> = {
  low: "Low",
  normal: "Normal",
  high: "High",
  urgent: "Urgent",
};

export const PRIORITY_ORDER = TASK_PRIORITY_ORDER;
