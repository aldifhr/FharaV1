/**
 * The one writer of `threadIndex` (Paradev B1 / threadbear T7): the
 * per-project thread list the sidebar reads, sorted by last activity.
 *
 * A chat and a task started in it are two threads, not one: the chat keeps the
 * row it had and the task gets a row of its own, so "Create task" never takes
 * the thread the user was writing in out of the list.
 *
 * `syncTaskThread` / `syncConversationThread` derive a row from its source
 * document and write it only when a shown field changed (title, status,
 * needsYou, branch, worktree, owner, archived). A preview-only or lease-only
 * change writes nothing. Callers: task status / title / branch writes
 * (`patchTask`), task inserts, conversation create / attach / rename and
 * throttled `lastMessageAt` bumps.
 */
import { isLegacyDirect } from "./legacyDirect";
import type { MutationCtx } from "@fhara/runtime/functions";
import type { Doc, Id } from "@fhara/runtime/data";

type ThreadRow = Doc<"threadIndex">;
type Shown = Pick<
  ThreadRow,
  "projectId" | "kind" | "title" | "status" | "needsYou" | "branchName" | "worktreeKey" | "ownerTaskId" | "archivedAt"
>;

/** A conversation's lastMessageAt moves the row at most this often. */
export const CONVERSATION_ACTIVITY_THROTTLE_MS = 60_000;
const TITLE_MAX = 200;

/** Fields a task patch may carry that the thread row shows. */
const TASK_SHOWN_FIELDS = ["status", "title", "branchName", "worktreePath", "pausedBy", "mode", "parentTaskId", "projectId", "archivedAt"];

export function normaliseTitle(raw: string): string | null {
  const title = raw.replace(/\s+/g, " ").trim().slice(0, TITLE_MAX);
  return title.length ? title : null;
}

/** Worktree path with trailing slashes dropped; falls back to the branch. */
export function worktreeKeyOf(worktreePath?: string, branchName?: string): string | undefined {
  const path = worktreePath?.replace(/\/+$/u, "");
  return path || branchName || undefined;
}

/** The row's status word and whether it waits on the user. */
export function taskThreadStatus(task: Pick<Doc<"tasks">, "status" | "mode" | "pausedBy">): { status: string; needsYou: boolean } {
  switch (task.status) {
    case "needs_approval":
      return { status: "needs you", needsYou: true };
    case "waiting_input":
      // A legacy direct thread (removed 2026-11-12) parked here: read-only, not a question.
      return isLegacyDirect(task) ? { status: "idle", needsYou: false } : { status: "needs you", needsYou: true };
    case "paused":
      return { status: task.pausedBy === "held" ? "held" : "paused", needsYou: false };
    default:
      return { status: task.status, needsYou: false };
  }
}

export function taskShown(task: Doc<"tasks">): Shown {
  const { status, needsYou } = taskThreadStatus(task);
  return {
    projectId: task.projectId,
    kind: "task",
    title: task.title,
    status,
    needsYou,
    branchName: task.branchName,
    worktreeKey: worktreeKeyOf(task.worktreePath, task.branchName),
    ownerTaskId: task.reviewFix?.ownerTaskId ?? task.parentTaskId,
    // Thread workspace: the user archived it (additive). The thread keeps
    // running; only the Active list stops showing it.
    archivedAt: task.archivedAt,
  };
}

/**
 * A project conversation's own row. A conversation whose `taskId` names a live
 * task (legacy: the task's own chat) has none: that row is the task's.
 */
export function conversationShown(conversation: Doc<"conversations">): Shown | null {
  if (!conversation.projectId || conversation.taskId) return null;
  const closed = conversation.status === "closed";
  return {
    projectId: conversation.projectId,
    kind: "conversation",
    title: conversation.title?.trim() || "Chat",
    status: closed ? "closed" : "idle",
    needsYou: false,
    branchName: undefined,
    worktreeKey: undefined,
    ownerTaskId: undefined,
    // Thread workspace: an explicit archive, else a closed conversation (a
    // closed chat keeps its history and reads as archived).
    archivedAt: conversation.archivedAt ?? (closed ? (conversation.updatedAt ?? conversation.createdAt) : undefined),
  };
}

function sameShown(row: ThreadRow, next: Shown): boolean {
  return (Object.keys(next) as Array<keyof Shown>).every((key) => row[key] === next[key]);
}

type SyncResult = "inserted" | "patched" | "deleted" | "unchanged";

/** Insert, patch or delete one row; returns what it did. */
async function upsert(
  ctx: MutationCtx,
  existing: ThreadRow | null,
  next: Shown | null,
  refs: { taskId?: Id<"tasks">; conversationId?: Id<"conversations"> },
  activityAt: number,
  opts: { seen?: boolean; touch?: boolean } = {},
): Promise<SyncResult> {
  const now = Date.now();
  if (!next) {
    if (!existing) return "unchanged";
    await ctx.db.delete(existing._id);
    return "deleted";
  }
  if (!existing) {
    await ctx.db.insert("threadIndex", {
      ...next,
      ...refs,
      lastActivityAt: activityAt,
      ...(opts.seen ? { seenAt: activityAt } : {}),
      updatedMs: now,
    });
    return "inserted";
  }
  const touched = opts.touch === true && activityAt > existing.lastActivityAt;
  if (sameShown(existing, next) && !touched) return "unchanged";
  await ctx.db.patch(existing._id, {
    ...next,
    lastActivityAt: Math.max(existing.lastActivityAt, activityAt),
    updatedMs: now,
  });
  return "patched";
}

/**
 * Sync a task's thread row.
 *
 * A task is a thread of its own: the row carries the task's id and nothing
 * else. A task started in a chat (`tasks.conversationId`) used to take over the
 * chat's row, so pressing "Create task" made the thread the user was writing in
 * leave the list and come back as the task, and the task's timeline showed the
 * chat again. Both now keep a row: the chat stays under "Threads", the task
 * shows under "Tasks", and each has its own address.
 */
export async function syncTaskThread(ctx: MutationCtx, taskId: Id<"tasks">, opts: { seen?: boolean } = {}): Promise<SyncResult> {
  const task = await ctx.db.get(taskId);
  const own = await ctx.db
    .query("threadIndex")
    .withIndex("by_task", (q) => q.eq("taskId", taskId))
    .unique();
  // A new row starts at the task's own last activity; a change moves it to now.
  const activityAt = own ? Date.now() : (task?.updatedAt ?? task?._creationTime ?? Date.now());
  const result = await upsert(ctx, own, task ? taskShown(task) : null, { taskId }, activityAt, opts);
  // A row an older index wrote for the chat and the task started in it is the
  // task's row: drop the chat link here, so the chat is indexed as the thread
  // it is (`syncConversationThread`).
  if (own && own.conversationId !== undefined && result !== "deleted") {
    await ctx.db.patch(own._id, { conversationId: undefined });
    return result === "unchanged" ? "patched" : result;
  }
  return result;
}

export async function syncConversationThread(
  ctx: MutationCtx,
  conversationId: Id<"conversations">,
  opts: { seen?: boolean } = {},
): Promise<SyncResult> {
  const conversation = await ctx.db.get(conversationId);
  // Legacy (removed 2026-11-12): `conversations.taskId` named the task whose
  // chat this conversation was, so its row is that task's row and the list
  // keeps one entry for it. A chat a task was started IN is not this case: it
  // keeps a row of its own (below).
  if (conversation?.taskId && (await ctx.db.get(conversation.taskId))) {
    const stale = await ctx.db
      .query("threadIndex")
      .withIndex("by_conversation", (q) => q.eq("conversationId", conversationId))
      .unique();
    const result = await syncTaskThread(ctx, conversation.taskId, opts);
    if (stale && stale.taskId !== conversation.taskId) await ctx.db.delete(stale._id);
    return result;
  }
  let existing = await ctx.db
    .query("threadIndex")
    .withIndex("by_conversation", (q) => q.eq("conversationId", conversationId))
    .unique();
  // A row an older index wrote for the chat and the task started in it: the
  // task keeps that row (`syncTaskThread` drops the link), and the chat is
  // written as the thread the user still writes in instead of losing its row.
  if (existing?.taskId) {
    await syncTaskThread(ctx, existing.taskId);
    existing = await ctx.db
      .query("threadIndex")
      .withIndex("by_conversation", (q) => q.eq("conversationId", conversationId))
      .unique();
  }
  const activityAt = conversation?.lastMessageAt ?? conversation?.updatedAt ?? conversation?.createdAt ?? Date.now();
  // Throttle: a message bump moves the row only once per window.
  const touch = !!existing && activityAt - existing.lastActivityAt >= CONVERSATION_ACTIVITY_THROTTLE_MS;
  return upsert(ctx, existing, conversation ? conversationShown(conversation) : null, { conversationId }, activityAt, {
    ...opts,
    touch,
  });
}

/**
 * `ctx.db.patch` on a task, then a thread-row sync when the patch touched a
 * shown field. Drop-in for task status / title / branch writes. A title from
 * the system never replaces a user rename (`titleSetBy: "user"`).
 */
export async function patchTask(ctx: MutationCtx, taskId: Id<"tasks">, fields: Partial<Doc<"tasks">>): Promise<void> {
  if ("title" in fields && (await ctx.db.get(taskId))?.titleSetBy === "user") {
    const { title: _userRenameStands, ...rest } = fields;
    fields = rest;
  }
  await ctx.db.patch(taskId, fields);
  if (Object.keys(fields).some((key) => TASK_SHOWN_FIELDS.includes(key))) await syncTaskThread(ctx, taskId);
}


/**
 * Mark one thread seen (thread workspace): `lastActivityAt > seenAt` is what
 * makes a row unread. `seenAt` lives on the derived row because it is a fact
 * about the reader, not about the task: `upsert` never rewrites it (it only
 * spreads the derived `Shown` fields and the activity time), so a status or
 * title change of the task keeps the row read. Returns false when the row is
 * gone.
 */
export async function markThreadSeen(
  ctx: MutationCtx,
  refs: { taskId?: Id<"tasks">; conversationId?: Id<"conversations"> },
  now = Date.now()
): Promise<boolean> {
  const existing = refs.taskId
    ? await ctx.db
        .query("threadIndex")
        .withIndex("by_task", (q) => q.eq("taskId", refs.taskId))
        .unique()
    : refs.conversationId
      ? await ctx.db
          .query("threadIndex")
          .withIndex("by_conversation", (q) => q.eq("conversationId", refs.conversationId))
          .unique()
      : null;
  if (!existing) return false;
  if (existing.seenAt !== undefined && existing.seenAt >= existing.lastActivityAt) return true;
  await ctx.db.patch(existing._id, { seenAt: Math.max(now, existing.lastActivityAt) });
  return true;
}

/**
 * The thread row a task or a conversation owns, or null when the index has
 * none. Reads run through the row's own index (`by_task` / `by_conversation`).
 */
export async function findThreadRow(
  ctx: Pick<MutationCtx, "db">,
  refs: { taskId?: Id<"tasks">; conversationId?: Id<"conversations"> }
): Promise<ThreadRow | null> {
  if (refs.taskId) {
    return (await ctx.db
      .query("threadIndex")
      .withIndex("by_task", (q) => q.eq("taskId", refs.taskId!))
      .unique()) as ThreadRow | null;
  }
  if (refs.conversationId) {
    return (await ctx.db
      .query("threadIndex")
      .withIndex("by_conversation", (q) => q.eq("conversationId", refs.conversationId!))
      .unique()) as ThreadRow | null;
  }
  return null;
}

/** What a turn measured or a compaction wrote for one thread. */
export interface ThreadContextRecord {
  /** The gauge the turn measured: what the thread still carries, in tokens. */
  tokens?: number;
  /** The summary a compaction wrote (absent when only the gauge moved). */
  summary?: string;
  /** The newest message the summary covers: the next prompt reads after it. */
  summaryAt?: number;
  /** How many turns the summary replaced. */
  summaryMessages?: number;
}

/**
 * Record a thread's context: the gauge its turn measured and, when a
 * compaction ran, the summary plus the cutoff it covers. These are facts about
 * the thread's own context, like `seenAt`, so `upsert` (which only spreads
 * the derived `Shown` fields and the activity time) never rewrites them.
 * Returns false when the thread has no row.
 */
export async function recordThreadContext(
  ctx: Pick<MutationCtx, "db">,
  refs: { taskId?: Id<"tasks">; conversationId?: Id<"conversations"> },
  record: ThreadContextRecord,
  now = Date.now()
): Promise<boolean> {
  const row = await findThreadRow(ctx, refs);
  if (!row) return false;
  const patch: Partial<Doc<"threadIndex">> = {};
  if (record.tokens !== undefined) {
    patch.contextTokens = record.tokens;
    patch.contextTokensAt = now;
  }
  if (record.summary !== undefined) {
    patch.contextSummary = record.summary;
    patch.contextSummaryAt = record.summaryAt ?? now;
    patch.contextSummaryMessages = record.summaryMessages ?? 0;
  }
  if (Object.keys(patch).length === 0) return true;
  await ctx.db.patch(row._id, patch);
  return true;
}
