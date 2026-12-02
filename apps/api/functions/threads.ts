/**
 * Threads: the one user-facing workspace. A thread is a conversation and a work
 * context at once — a task's thread, or the project's own conversation — and
 * everything about it (messages, agent replies, delegations, execution updates,
 * tool calls, file changes, checks, approvals, questions, completion) renders in
 * that one timeline. Backend for the thread workspace and rename everywhere.
 *
 * The list is the derived `threadIndex` row (written only by
 * lib/threadIndex.ts). Nothing here starts, plans or routes work: creating a
 * task is `tasks.createFromCommand`, the CTO plans it and the worker runs it.
 * Creating a thread here starts a conversation, never a task.
 */
import { v } from "@fhara/runtime/values";
import { internalMutation, mutation, query } from "@fhara/runtime/functions";
import { internal } from "@fhara/runtime/api";
import { assertProjectAccess, assertTaskAccess, getAccessibleConversation } from "./lib/authz";
import { markThreadSeen, normaliseTitle, syncConversationThread, syncTaskThread } from "./lib/threadIndex";
import { backfillConversationTitles } from "./lib/threadTitle";
import { isPersonalConversation } from "./lib/conversationShape";
import { threadLifecycle, type ThreadLifecycle } from "./lib/threadLifecycle";
import { contextUsage } from "./lib/threadContext";
import { deleteConversationCascade } from "./lib/conversationCascade";
import { removeTaskThread, taskThreadDeleteRefusal } from "./lib/threadRemoval";
import { recordAudit } from "./lib/recordAudit";

const LIST_DEFAULT = 100;
const LIST_MAX = 300;
const BACKFILL_BATCH = 100;
/** Most rows one heal of an old project indexes. */
const SYNC_LIMIT = 200;

/**
 * Index this project's existing tasks and conversations into the thread list.
 * Rows written before `threadIndex` existed have no thread row, so the list
 * would read "no threads" for a project that has work. The thread list calls
 * this once when it comes back empty, and it writes through the same single
 * writer as every other path (`syncTaskThread` / `syncConversationThread`), so
 * the index still has one source of truth. Bounded: a long history cannot
 * stall the click.
 */
export const syncIndex = mutation({
  args: { projectId: v.id("projects"), limit: v.optional(v.number()) },
  handler: async (ctx, args): Promise<{ indexed: number }> => {
    const project = await assertProjectAccess(ctx, args.projectId);
    const limit = Math.min(Math.max(1, Math.floor(args.limit ?? SYNC_LIMIT)), SYNC_LIMIT);
    let indexed = 0;
    // The rows the user just created count as seen: only an older task with
    // real activity behind it reads unread.
    const tasks = await ctx.db.query("tasks").withIndex("by_project", (q) => q.eq("projectId", project._id)).take(limit);
    for (const task of tasks) {
      if ((await syncTaskThread(ctx, task._id, { seen: true })) !== "unchanged") indexed += 1;
    }
    const conversations = await ctx.db
      .query("conversations")
      .withIndex("by_project", (q) => q.eq("projectId", project._id))
      .take(limit);
    for (const conversation of conversations) {
      if ((await syncConversationThread(ctx, conversation._id, { seen: true })) !== "unchanged") indexed += 1;
    }
    // Threads written before titles came from the first request all read "Chat":
    // this heal names them from their own first message, bounded per run.
    await backfillConversationTitles(ctx, project._id);
    return { indexed };
  },
});

/**
 * The project's threads for the thread workspace: tasks and project
 * conversations, newest activity first. `search` is a literal, case-insensitive
 * title match; `includeArchived` decides whether archived rows are listed.
 * `lifecycle` is derived here, never stored (lib/threadLifecycle.ts).
 */
export const list = query({
  args: {
    projectId: v.id("projects"),
    limit: v.optional(v.number()),
    /** Archived threads stay readable: the list shows them under "Archived". */
    includeArchived: v.optional(v.boolean()),
    /** Filter the list by title. Empty = every thread. */
    search: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await assertProjectAccess(ctx, args.projectId);
    const limit = Math.min(Math.max(1, Math.floor(args.limit ?? LIST_DEFAULT)), LIST_MAX);
    const needle = (args.search ?? "").trim().toLowerCase();
    const rows = await ctx.db
      .query("threadIndex")
      .withIndex("by_project_and_activity", (q) => q.eq("projectId", args.projectId))
      .order("desc")
      .take(limit);
    // One thread, one row. Two rows for the same task or conversation can only
    // come from an older sync; the newest row wins and the other is hidden, so
    // the list can never show the same work twice.
    const listed = new Set<string>();
    return rows
      // The filters run after the bounded read, so the read stays indexed and
      // a hidden archived row never changes which active rows were read.
      .filter((row) => args.includeArchived === true || row.archivedAt === undefined)
      .filter((row) => !needle || row.title.toLowerCase().includes(needle))
      .map((row) => {
        const archived = row.archivedAt !== undefined;
        const lifecycle: ThreadLifecycle = threadLifecycle({
          kind: row.kind,
          status: row.status,
          needsYou: row.needsYou,
          archived,
        });
        return {
          id: row._id,
          // A row that opens a task IS a task, whatever an older sync wrote
          // in `kind`: the group and the deep link follow the row's own work.
          kind: row.taskId ? ("task" as const) : row.kind === "direct" ? ("task" as const) : row.kind,
          taskId: row.taskId ?? null,
          conversationId: row.conversationId ?? null,
          ownerTaskId: row.ownerTaskId ?? null,
          title: row.title,
          status: row.status,
          lifecycle,
          needsYou: row.needsYou,
          unread: row.lastActivityAt > (row.seenAt ?? 0),
          branchName: row.branchName ?? null,
          worktreeKey: row.worktreeKey ?? null,
          preview: row.preview ?? null,
          lastActivityAt: row.lastActivityAt,
          archived,
        };
      })
      .filter((row) => {
        const key = row.taskId ?? row.conversationId ?? row.id;
        if (listed.has(key)) return false;
        listed.add(key);
        return true;
      });
  },
});

/**
 * One thread's context gauge (lib/threadContext.ts): what the thread carries
 * against the 1M-token window, as its last turn measured it, and when its last
 * compaction ran. The composer shows it beside Send; the thread list does not.
 */
export const threadContext = query({
  args: {
    projectId: v.id("projects"),
    taskId: v.optional(v.id("tasks")),
    conversationId: v.optional(v.id("conversations")),
  },
  handler: async (ctx, args) => {
    await assertProjectAccess(ctx, args.projectId);
    const row = args.taskId
      ? await ctx.db.query("threadIndex").withIndex("by_task", (q) => q.eq("taskId", args.taskId!)).unique()
      : args.conversationId
        ? await ctx.db.query("threadIndex").withIndex("by_conversation", (q) => q.eq("conversationId", args.conversationId!)).unique()
        : null;
    // A row of another project is not this project's reading.
    if (!row || row.projectId !== args.projectId) return null;
    return {
      usage: contextUsage(row.contextTokens ?? 0),
      compactedAt: row.contextSummaryAt ?? null,
    };
  },
});

/**
 * What a deep link's `:threadId` (`/project/:projectId/:threadId`) names in
 * this project: a task, a conversation, or nothing. The id is free text from
 * the address bar, so it is normalised first. A row from another project
 * comes back with `projectId: null` (the caller learns nothing about it);
 * the web decides the view in `threadLinkView` (lib/threadTree.ts).
 */
export const resolveLink = query({
  args: { projectId: v.id("projects"), threadId: v.string() },
  handler: async (ctx, args) => {
    await assertProjectAccess(ctx, args.projectId);
    const own = (projectId: string | undefined) => (projectId === args.projectId ? args.projectId : null);
    const taskId = ctx.db.normalizeId("tasks", args.threadId);
    const task = taskId ? await ctx.db.get(taskId) : null;
    if (task) return { kind: "task" as const, projectId: own(task.projectId), personal: false, taskChat: false, status: own(task.projectId) ? task.status : null };
    const conversationId = ctx.db.normalizeId("conversations", args.threadId);
    const conversation = conversationId ? await ctx.db.get(conversationId) : null;
    if (!conversation) return null;
    const projectId = own(conversation.projectId);
    return {
      kind: "conversation" as const,
      projectId,
      personal: projectId ? isPersonalConversation(conversation) : false,
      taskChat: projectId ? Boolean(conversation.taskId) : false,
      status: projectId ? conversation.status : null,
    };
  },
});

/**
 * Start a thread: a new project conversation. It has no task behind it until a
 * request in it turns into one, so nothing is planned and no agent runs here.
 * `title` is optional; the list shows "Thread" until the first message or a
 * rename names it.
 */
export const create = mutation({
  args: { projectId: v.id("projects"), title: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const project = await assertProjectAccess(ctx, args.projectId);
    const title = normaliseTitle(args.title ?? "") ?? undefined;
    const now = Date.now();
    const conversationId = await ctx.db.insert("conversations", {
      projectId: project._id,
      kind: "project",
      status: "active",
      ...(title ? { title } : {}),
      createdAt: now,
      updatedAt: now,
    });
    // A thread the user just created is not unread.
    await syncConversationThread(ctx, conversationId, { seen: true });
    return { conversationId };
  },
});

/**
 * Archive or unarchive one thread. Archiving deletes nothing and stops nothing:
 * the thread and its history stay, the list stops showing it under Active. A
 * closed conversation stays archived — start a new thread instead.
 */
export const archive = mutation({
  args: {
    projectId: v.id("projects"),
    taskId: v.optional(v.id("tasks")),
    conversationId: v.optional(v.id("conversations")),
    archived: v.boolean(),
  },
  handler: async (ctx, args): Promise<{ archived: boolean }> => {
    if (!!args.taskId === !!args.conversationId) throw new Error("Pass exactly one of taskId or conversationId");
    await assertProjectAccess(ctx, args.projectId);
    if (args.taskId) {
      const task = await assertTaskAccess(ctx, args.taskId);
      if (task.projectId !== args.projectId) throw new Error("Task does not belong to this project");
      await ctx.db.patch(task._id, { archivedAt: args.archived ? Date.now() : undefined });
      await syncTaskThread(ctx, task._id);
      return { archived: args.archived };
    }
    const { conversation } = await getAccessibleConversation(ctx, args.conversationId!);
    if (conversation.projectId !== args.projectId) throw new Error("Conversation does not belong to this project");
    if (isPersonalConversation(conversation)) throw new Error("A personal chat is not a project thread");
    if (conversation.taskId) throw new Error("This thread belongs to a task; archive the task instead");
    if (!args.archived && conversation.status === "closed") {
      throw new Error("A closed thread stays archived. Start a new thread.");
    }
    await ctx.db.patch(conversation._id, {
      archivedAt: args.archived ? Date.now() : undefined,
      updatedAt: Date.now(),
    });
    await syncConversationThread(ctx, conversation._id);
    return { archived: args.archived };
  },
});

/**
 * Delete one thread and everything it holds. This is the permanent action
 * next to Archive: the task's rows (messages, approvals, execution, events,
 * file changes) or the conversation's rows all go in the same transaction,
 * then the thread row itself. A thread that is still running, or that a worker
 * is resuming, is refused: its rows are being written right now, and Stop or
 * Archive is the right move for it first.
 *
 * Deleting the work is the user's call, so it never happens for them: no
 * timeout, no cleanup job and no failed run deletes a thread.
 */
export const remove = mutation({
  args: {
    projectId: v.id("projects"),
    taskId: v.optional(v.id("tasks")),
    conversationId: v.optional(v.id("conversations")),
  },
  handler: async (ctx, args): Promise<{ removed: "task" | "conversation" }> => {
    if (!!args.taskId === !!args.conversationId) throw new Error("Pass exactly one of taskId or conversationId");
    await assertProjectAccess(ctx, args.projectId);
    if (args.taskId) {
      const task = await assertTaskAccess(ctx, args.taskId);
      if (task.projectId !== args.projectId) throw new Error("Task does not belong to this project");
      const refusal = taskThreadDeleteRefusal(task);
      if (refusal) throw new Error(refusal);
      const label = task.title?.trim() || "thread";
      await removeTaskThread(ctx, task);
      await recordAudit(ctx, {
        action: "thread.remove",
        target: label,
        projectId: args.projectId,
        taskId: task._id,
        details: { kind: "task", status: task.status },
      });
      return { removed: "task" };
    }
    const { conversation } = await getAccessibleConversation(ctx, args.conversationId!);
    if (conversation.projectId !== args.projectId) throw new Error("Conversation does not belong to this project");
    if (isPersonalConversation(conversation)) throw new Error("A personal chat is not a project thread");
    if (conversation.taskId) throw new Error("This thread belongs to a task; delete the task instead");
    const label = conversation.title?.trim() || "thread";
    // One mutation = one transaction: either the whole conversation goes or none of it.
    const { messages } = await deleteConversationCascade(ctx, conversation);
    await recordAudit(ctx, {
      action: "thread.remove",
      target: label,
      projectId: args.projectId,
      details: { kind: "conversation", messages },
    });
    return { removed: "conversation" };
  },
});

/** Mark one thread read: the list stops calling it unread. */
export const markSeen = mutation({
  args: {
    projectId: v.id("projects"),
    taskId: v.optional(v.id("tasks")),
    conversationId: v.optional(v.id("conversations")),
  },
  handler: async (ctx, args): Promise<{ seen: boolean }> => {
    if (!!args.taskId === !!args.conversationId) throw new Error("Pass exactly one of taskId or conversationId");
    await assertProjectAccess(ctx, args.projectId);
    if (args.taskId) {
      const task = await assertTaskAccess(ctx, args.taskId);
      if (task.projectId !== args.projectId) throw new Error("Task does not belong to this project");
    } else {
      await getAccessibleConversation(ctx, args.conversationId!);
    }
    const seen = await markThreadSeen(ctx, { taskId: args.taskId, conversationId: args.conversationId });
    return { seen };
  },
});

const threadRef = {
  taskId: v.optional(v.id("tasks")),
  conversationId: v.optional(v.id("conversations")),
};

/** Rename a task or a conversation. Empty or whitespace titles are refused. */
export const rename = mutation({
  args: { ...threadRef, title: v.string() },
  handler: async (ctx, args) => {
    const title = normaliseTitle(args.title);
    if (!title) throw new Error("Title cannot be empty");
    if (!!args.taskId === !!args.conversationId) throw new Error("Pass exactly one of taskId or conversationId");
    if (args.taskId) {
      await assertTaskAccess(ctx, args.taskId);
      await ctx.db.patch(args.taskId, { title, titleSetBy: "user", updatedAt: Date.now() });
      await syncTaskThread(ctx, args.taskId);
      return { title };
    }
    const { conversation } = await getAccessibleConversation(ctx, args.conversationId!);
    await ctx.db.patch(conversation._id, { title, updatedAt: Date.now() });
    await syncConversationThread(ctx, conversation._id);
    return { title };
  },
});

/**
 * One-off, capped and idempotent: index existing tasks, then conversations,
 * BACKFILL_BATCH per run, rescheduling itself until both tables are done.
 * Rows it creates count as seen. Run once after deploy: `npx runtime run threads:backfill`.
 */
export const backfill = internalMutation({
  args: {
    table: v.optional(v.union(v.literal("tasks"), v.literal("conversations"))),
    cursor: v.optional(v.union(v.string(), v.null())),
    written: v.optional(v.number()),
    once: v.optional(v.boolean()),
  },
  handler: async (ctx, args): Promise<{ done: boolean; written: number }> => {
    const table = args.table ?? "tasks";
    let written = args.written ?? 0;
    const page = await ctx.db.query(table).paginate({ cursor: args.cursor ?? null, numItems: BACKFILL_BATCH });
    for (const doc of page.page) {
      const result =
        table === "tasks"
          ? await syncTaskThread(ctx, doc._id as never, { seen: true })
          : await syncConversationThread(ctx, doc._id as never, { seen: true });
      if (result !== "unchanged") written += 1;
    }
    const next = page.isDone
      ? table === "tasks"
        ? { table: "conversations" as const, cursor: null }
        : null
      : { table, cursor: page.continueCursor };
    if (next && !args.once) await ctx.scheduler.runAfter(0, internal.threads.backfill, { ...next, written });
    return { done: !next, written };
  },
});
