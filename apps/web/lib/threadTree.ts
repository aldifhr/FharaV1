/**
 * Pure thread helpers: the `threads.list` row shape the command menu's recent
 * threads read (lib/commandMenu.ts), their order, where a thread opens, and
 * what a thread deep link names. No React, no FharaRuntime, so it is unit tested
 * in tests/unit/threadTree.test.mjs.
 *
 * (The sidebar Threads section that grouped, filtered and keyboard-walked
 * these rows was removed; threads open from the board, Needs you, Inbox,
 * ⌘K and deep links.)
 */

type ThreadKind = "task" | "conversation";

/** One `threads.list` row plus the project it came from. */
export type ThreadItem = {
  id: string;
  kind: ThreadKind;
  taskId: string | null;
  conversationId: string | null;
  ownerTaskId: string | null;
  title: string;
  status: string;
  needsYou: boolean;
  unread: boolean;
  branchName: string | null;
  lastActivityAt: number;
  projectId: string;
  projectName: string;
};

const activity = (row: { lastActivityAt: number }) =>
  Number.isFinite(row.lastActivityAt) && row.lastActivityAt > 0 ? row.lastActivityAt : null;

/** Newest first; ties by title then id; rows without a timestamp last. */
export function compareThreads(a: ThreadItem, b: ThreadItem): number {
  const ta = activity(a);
  const tb = activity(b);
  if (ta === null && tb !== null) return 1;
  if (tb === null && ta !== null) return -1;
  if (ta !== null && tb !== null && ta !== tb) return tb - ta;
  const byTitle = a.title.localeCompare(b.title);
  if (byTitle !== 0) return byTitle;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * The project workspace page (`/project/:projectId`): the thread list, with no
 * thread open. */
export function projectHref(projectId: string): string {
  return `/project/${projectId}`;
}

/**
 * Where one thread opens, by the ids it is known by:
 *
 * - a task inside a thread: `/project/:projectId/thread/:threadId/:taskId`
 * - a task with a thread of its own: `/project/:projectId/thread/:taskId`
 * - a plain conversation: `/project/:projectId/thread/:conversationId`
 * - neither: the project page.
 *
 * A task and the chat it was asked in are two threads with a row each, so a
 * task opens at its own address and the chat at its own. The two-segment form
 * is what a link saved before that split still carries: it resolves to the
 * task, which then opens at its own address (`threadTarget`).
 */
export function threadPath(
  projectId: string,
  thread: { taskId: string | null; conversationId: string | null }
): string {
  const base = `${projectHref(projectId)}/thread`;
  if (thread.conversationId) {
    return thread.taskId ? `${base}/${thread.conversationId}/${thread.taskId}` : `${base}/${thread.conversationId}`;
  }
  return thread.taskId ? `${base}/${thread.taskId}` : projectHref(projectId);
}

/** Where a `threads.list` row opens: its own address (see `threadPath`). */
export function threadHref(row: Pick<ThreadItem, "projectId" | "taskId" | "conversationId">): string {
  return threadPath(row.projectId, row);
}

/** `threads.resolveLink`: what a deep link's id names (`projectId` is null for another project's row). */
export type ThreadLink = {
  kind: "task" | "conversation";
  projectId: string | null;
  personal: boolean;
  taskChat: boolean;
  status: string | null;
} | null;

export type ThreadLinkView = "loading" | "task" | "conversation" | "not_found";

/**
 * The main view for `/project/:projectId/thread/:threadId`. A task of this
 * project opens its thread; a project conversation of this project shows that
 * conversation. Anything else (an unknown id, another project's row, a
 * personal chat, a task's own chat) is "Thread not found".
 */
export function threadLinkView(projectId: string, link: ThreadLink | undefined): ThreadLinkView {
  if (link === undefined) return "loading";
  if (!link || link.projectId !== projectId) return "not_found";
  if (link.kind === "task") return "task";
  return link.personal || link.taskChat ? "not_found" : "conversation";
}

/** What a thread URL names: the thread list, one thread, or nothing here. */
export type ThreadTarget = {
  view: "loading" | "found" | "not_found";
  selected: { taskId: string | null; conversationId: string | null } | null;
};

/**
 * What the address names, once its ids are resolved:
 *
 * - `/project/:projectId` — the thread list, nothing open
 * - `/project/:projectId/thread/:threadId` — that task or that conversation
 * - `/project/:projectId/thread/:threadId/:taskId` — the task inside it
 *
 * Both spans resolve through `threads.resolveLink` (`thread`, and `task` when
 * the path carries one), so an unknown id, another project's row, a personal
 * chat or a task's own chat is "not found". `undefined` means still resolving.
 */
export function threadTarget(
  projectId: string,
  ids: { threadId?: string; taskId?: string },
  thread: ThreadLink | undefined,
  task: ThreadLink | undefined
): ThreadTarget {
  const { threadId, taskId } = ids;
  if (!threadId) return { view: "found", selected: null };
  if (taskId) {
    if (thread === undefined || task === undefined) return { view: "loading", selected: null };
    if (threadLinkView(projectId, task) !== "task") return { view: "not_found", selected: null };
    // The thread span only says where the task lives: a task with a thread of
    // its own has no conversation behind it.
    const parent = threadLinkView(projectId, thread) === "conversation" ? threadId : null;
    return { view: "found", selected: { taskId, conversationId: parent } };
  }
  const view = threadLinkView(projectId, thread);
  if (view === "loading") return { view: "loading", selected: null };
  if (view === "not_found") return { view: "not_found", selected: null };
  // A task, or the project's own conversation: the row the sidebar highlights.
  return {
    view: "found",
    selected: view === "task" ? { taskId: threadId, conversationId: null } : { taskId: null, conversationId: threadId },
  };
}
