/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";
import { patchTask, syncConversationThread, syncTaskThread, taskThreadStatus } from "./lib/threadIndex";
import { reviewRequired, threadLifecycle } from "./lib/threadLifecycle";

/** Paradev B1: threadIndex, threads.list / rename / backfill. */

const modules = import.meta.glob("./**/*.ts");

async function seed() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const projectId = await ctx.db.insert("projects", { name: "P", workspacePath: "/tmp/p", mainBranch: "main" });
    const ownerId = await ctx.db.insert("tasks", {
      projectId,
      title: "Add auth",
      command: "add auth",
      status: "done",
      branchName: "fhara/auth",
      worktreePath: "/tmp/p/.wt/fhara/auth/",
      updatedAt: 1_000,
    });
    const fixId = await ctx.db.insert("tasks", {
      projectId,
      title: "Fix review round 1",
      command: "fix",
      status: "running",
      parentTaskId: ownerId,
      branchName: "fhara/auth",
      worktreePath: "/tmp/p/.wt/fhara/auth",
      updatedAt: 2_000,
    });
    const conversationId = await ctx.db.insert("conversations", { projectId, status: "active", createdAt: 500, title: "Planning" });
    return { projectId, ownerId, fixId, conversationId };
  });
  return { t, ...ids };
}

const rowsOf = (t: ReturnType<typeof convexTest>) => t.run((ctx) => ctx.db.query("threadIndex").collect());

describe("threadIndex", () => {
  test("backfill is idempotent and indexes tasks and project conversations", async () => {
    const { t, projectId, ownerId, fixId } = await seed();
    const first = await t.mutation(internal.threads.backfill, { once: true });
    expect(first.done).toBe(false);
    await t.mutation(internal.threads.backfill, { table: "conversations", once: true });
    expect(await rowsOf(t)).toHaveLength(3);
    const again = await t.mutation(internal.threads.backfill, { once: true });
    const againConv = await t.mutation(internal.threads.backfill, { table: "conversations", once: true });
    expect(again.written + againConv.written).toBe(0);
    expect(await rowsOf(t)).toHaveLength(3);

    const list = await t.query(api.threads.list, { projectId });
    expect(list.map((row) => row.kind).sort()).toEqual(["conversation", "task", "task"]);
    // Newest activity first; backfilled rows count as seen.
    expect(list[0].taskId).toBe(fixId);
    expect(list.every((row) => !row.unread)).toBe(true);
    // list returns fix tasks with ownerTaskId, sharing the owner's worktree key.
    const fix = list.find((row) => row.taskId === fixId)!;
    const owner = list.find((row) => row.taskId === ownerId)!;
    expect(fix.ownerTaskId).toBe(ownerId);
    expect(fix.worktreeKey).toBe(owner.worktreeKey);
  });

  test("a preview-only change writes nothing; a status change writes one row", async () => {
    const { t, fixId } = await seed();
    await t.run((ctx) => syncTaskThread(ctx, fixId, { seen: true }));
    const before = (await rowsOf(t))[0];
    await t.run((ctx) => patchTask(ctx, fixId, { leaseExpiresAt: 99, updatedAt: 3_000 }));
    await t.run((ctx) => ctx.db.patch(before._id, { preview: "new text" }));
    expect(await t.run((ctx) => syncTaskThread(ctx, fixId))).toBe("unchanged");
    expect((await rowsOf(t))[0].updatedMs).toBe(before.updatedMs);
    await t.run((ctx) => patchTask(ctx, fixId, { status: "needs_approval" }));
    const rows = await rowsOf(t);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("needs you");
    expect(rows[0].needsYou).toBe(true);
  });

  test("conversation message bumps are throttled", async () => {
    const { t, conversationId } = await seed();
    await t.run((ctx) => syncConversationThread(ctx, conversationId, { seen: true }));
    await t.run((ctx) => ctx.db.patch(conversationId, { lastMessageAt: 10_000 }));
    expect(await t.run((ctx) => syncConversationThread(ctx, conversationId))).toBe("unchanged");
    await t.run((ctx) => ctx.db.patch(conversationId, { lastMessageAt: 120_000 }));
    expect(await t.run((ctx) => syncConversationThread(ctx, conversationId))).toBe("patched");
  });

  test("legacy direct threads in waiting_input read as idle, not needs you", () => {
    expect(taskThreadStatus({ status: "waiting_input", mode: "direct" })).toEqual({ status: "idle", needsYou: false });
    expect(taskThreadStatus({ status: "waiting_input" })).toEqual({ status: "needs you", needsYou: true });
    expect(taskThreadStatus({ status: "paused", pausedBy: "held" }).status).toBe("held");
  });

  test("rename patches the title, sets titleSetBy user and refuses blanks", async () => {
    const { t, projectId, ownerId, conversationId } = await seed();
    await t.mutation(api.threads.rename, { taskId: ownerId, title: "  Auth   flow " });
    const task = await t.run((ctx) => ctx.db.get(ownerId));
    expect(task?.title).toBe("Auth flow");
    expect(task?.titleSetBy).toBe("user");
    await expect(t.mutation(api.threads.rename, { taskId: ownerId, title: "   " })).rejects.toThrow(/empty/);
    // The system does not overwrite a user rename.
    await t.run((ctx) => patchTask(ctx, ownerId, { title: "System title", status: "running" }));
    expect((await t.run((ctx) => ctx.db.get(ownerId)))?.title).toBe("Auth flow");
    await t.mutation(api.threads.rename, { conversationId, title: "Roadmap" });
    const list = await t.query(api.threads.list, { projectId });
    expect(list.find((row) => row.taskId === ownerId)?.title).toBe("Auth flow");
    expect(list.find((row) => row.conversationId === conversationId)?.title).toBe("Roadmap");
  });

  test("deleting a task takes its thread row with it", async () => {
    const { t, projectId, ownerId } = await seed();
    await t.run((ctx) => syncTaskThread(ctx, ownerId, { seen: true }));
    expect(await rowsOf(t)).toHaveLength(1);

    await t.mutation(api.tasks.remove, { taskId: ownerId });

    expect(await rowsOf(t)).toHaveLength(0);
    expect(await t.query(api.threads.list, { projectId })).toHaveLength(0);
  });

  test("the project cascade deletes thread rows", async () => {
    const { t, projectId } = await seed();
    await t.mutation(internal.threads.backfill, { once: true });
    expect((await rowsOf(t)).length).toBeGreaterThan(0);
    let step = 0;
    let deleted = 0;
    for (let i = 0; i < 100; i++) {
      const out = await t.mutation(internal.projects.cascadeDelete, { projectId, step, deleted });
      if (out.done) break;
      ({ step, deleted } = out);
    }
    expect(await rowsOf(t)).toHaveLength(0);
  });
});


/** Thread workspace: lifecycle, create / archive / mark seen, direct invocation. */

describe("thread lifecycle", () => {
  test("a lifecycle is derived from the recorded state, never assumed", () => {
    const row = (over = {}) => ({ status: "idle", needsYou: false, ...over });
    // Only a verified done (completeTask after acceptance/coverage) reads completed.
    expect(threadLifecycle(row({ status: "done" }))).toBe("completed");
    expect(threadLifecycle(row({ status: "failed" }))).toBe("failed");
    expect(threadLifecycle(row({ status: "cancelled" }))).toBe("failed");
    expect(threadLifecycle(row({ status: "running" }))).toBe("in_progress");
    expect(threadLifecycle(row({ status: "queued" }))).toBe("in_progress");
    // A decision the user owns is "waiting for you", not work in progress.
    expect(threadLifecycle(row({ status: "needs you", needsYou: true }))).toBe("waiting_for_user");
    expect(threadLifecycle(row({ status: "paused" }))).toBe("waiting_for_user");
    // A provider hold waits on something that is not the user.
    expect(threadLifecycle(row({ status: "held" }))).toBe("held");
    // An agent that stopped replying is not a completed thread.
    expect(threadLifecycle(row())).toBe("idle");
    // Archiving wins over the state the thread reached.
    expect(threadLifecycle(row({ status: "done", archived: true }))).toBe("archived");
  });

  test("review required comes from a review/QA pass parked on the user", () => {
    expect(reviewRequired([{ kind: "code_change", status: "completed" }])).toBe(false);
    expect(reviewRequired([{ kind: "review", status: "waiting_approval" }])).toBe(true);
    expect(reviewRequired([{ kind: "qa", status: "waiting_approval" }])).toBe(true);
    expect(reviewRequired([{ kind: "review", status: "completed" }])).toBe(false);
    expect(reviewRequired(undefined)).toBe(false);
  });
});

describe("thread workspace", () => {
  test("create lists a new thread as idle, then archive hides it", async () => {
    const { t, projectId } = await seed();
    const { conversationId } = await t.mutation(api.threads.create, { projectId, title: "Retire the login page" });
    const active = await t.query(api.threads.list, { projectId });
    const created = active.find((row) => row.conversationId === conversationId)!;
    expect(created).toMatchObject({ title: "Retire the login page", lifecycle: "idle", archived: false, unread: false });

    await t.mutation(api.threads.archive, { projectId, conversationId, archived: true });
    const hidden = await t.query(api.threads.list, { projectId });
    expect(hidden.some((row) => row.conversationId === conversationId)).toBe(false);
    const archived = await t.query(api.threads.list, { projectId, includeArchived: true });
    expect(archived.find((row) => row.conversationId === conversationId)).toMatchObject({
      lifecycle: "archived",
      archived: true,
    });

    await t.mutation(api.threads.archive, { projectId, conversationId, archived: false });
    const back = await t.query(api.threads.list, { projectId });
    expect(back.some((row) => row.conversationId === conversationId)).toBe(true);
  });

  test("a task thread archives and unarchives without touching its work", async () => {
    const { t, projectId, ownerId } = await seed();
    await t.run((ctx) => syncTaskThread(ctx, ownerId));
    await t.mutation(api.threads.archive, { projectId, taskId: ownerId, archived: true });
    expect((await t.run((ctx) => ctx.db.get(ownerId)))?.status).toBe("done");
    const archived = await t.query(api.threads.list, { projectId, includeArchived: true });
    expect(archived.find((row) => row.taskId === ownerId)?.lifecycle).toBe("archived");
    await t.mutation(api.threads.archive, { projectId, taskId: ownerId, archived: false });
    const active = await t.query(api.threads.list, { projectId });
    expect(active.find((row) => row.taskId === ownerId)?.lifecycle).toBe("completed");
  });

  test("search filters by title and mark seen clears unread", async () => {
    const { t, projectId, ownerId } = await seed();
    await t.run((ctx) => syncTaskThread(ctx, ownerId));
    const before = await t.query(api.threads.list, { projectId });
    expect(before.find((row) => row.taskId === ownerId)?.unread).toBe(true);
    expect(await t.mutation(api.threads.markSeen, { projectId, taskId: ownerId })).toEqual({ seen: true });
    const after = await t.query(api.threads.list, { projectId });
    expect(after.find((row) => row.taskId === ownerId)?.unread).toBe(false);

    const hit = await t.query(api.threads.list, { projectId, search: "auth" });
    expect(hit.map((row) => row.taskId)).toEqual([ownerId]);
    const miss = await t.query(api.threads.list, { projectId, search: "nothing like this" });
    expect(miss).toEqual([]);
  });

  test("a closed thread cannot be unarchived; start a new one instead", async () => {
    const { t, projectId } = await seed();
    const { conversationId } = await t.mutation(api.threads.create, { projectId });
    await t.run((ctx) => ctx.db.patch(conversationId, { status: "closed" }));
    await expect(t.mutation(api.threads.archive, { projectId, conversationId, archived: false })).rejects.toThrow(/closed/);
  });

  test("a thread message addresses a teammate of this project's team only", async () => {
    const { t, projectId, ownerId } = await seed();
    const agentId = await t.run((ctx) =>
      ctx.db.insert("agents", { name: "Frontend", role: "frontend", status: "idle", isEnabled: true })
    );
    await t.run((ctx) => ctx.db.patch(projectId, { agentIds: [agentId] }));
    const messageId = await t.mutation(api.messages.insertThreadMessage, {
      projectId,
      taskId: ownerId,
      content: "@Frontend please check the empty state",
      addressedAgentIds: [agentId],
    });
    // The addressed turn carries the chat reply lifecycle and its recipients,
    // so the reply lands in this thread (chat.replyToChat).
    const message = await t.run((ctx) => ctx.db.get(messageId));
    expect(message).toMatchObject({ taskId: ownerId, authorType: "user", replyStatus: "pending" });
    expect(message?.replyOptions?.preferredAgentIds).toEqual([agentId]);

    // A plain thread message schedules no reply at all.
    const plainId = await t.mutation(api.messages.insertThreadMessage, {
      projectId,
      taskId: ownerId,
      content: "just a note in this thread",
    });
    expect((await t.run((ctx) => ctx.db.get(plainId)))?.replyStatus).toBeUndefined();

    // An agent outside this project's team fails closed instead of addressing nobody.
    const strangerId = await t.run((ctx) =>
      ctx.db.insert("agents", { name: "Stranger", role: "backend", status: "idle", isEnabled: true })
    );
    await expect(
      t.mutation(api.messages.insertThreadMessage, {
        projectId,
        taskId: ownerId,
        content: "@Stranger do this",
        addressedAgentIds: [strangerId],
      })
    ).rejects.toThrow(/team/);
  });
});


describe("thread list heals old rows", () => {
  test("syncIndex indexes a project whose work predates the thread index", async () => {
    const { t, projectId, ownerId } = await seed();
    // Written before `threadIndex` existed: no row, so the list reads empty.
    expect(await t.run((ctx) => ctx.db.query("threadIndex").collect())).toEqual([]);
    expect(await t.query(api.threads.list, { projectId })).toEqual([]);

    // Indexes every row of the project: both tasks and the conversation.
    expect(await t.mutation(api.threads.syncIndex, { projectId })).toEqual({ indexed: 3 });
    const rows = await t.query(api.threads.list, { projectId });
    expect(rows.some((row) => row.taskId === ownerId)).toBe(true);
    expect(rows.some((row) => row.kind === "conversation")).toBe(true);
    // Idempotent: a second heal writes nothing.
    expect(await t.mutation(api.threads.syncIndex, { projectId })).toEqual({ indexed: 0 });
  });
});


describe("deleting a thread", () => {
  test("a task thread and every row it owns are gone, and neither is listed", async () => {
    const { t, projectId, ownerId, fixId } = await seed();
    await t.run((ctx) => syncTaskThread(ctx, ownerId));
    await t.run((ctx) => ctx.db.insert("messages", { projectId, taskId: ownerId, authorType: "user", content: "hi" }));
    await t.run((ctx) => ctx.db.insert("taskEvents", { projectId, taskId: ownerId, type: "task.started", level: "info" }));

    expect(await t.mutation(api.threads.remove, { projectId, taskId: ownerId })).toEqual({ removed: "task" });
    expect(await t.run((ctx) => ctx.db.get(ownerId))).toBeNull();
    expect(await t.run((ctx) => ctx.db.query("messages").withIndex("by_task", (q) => q.eq("taskId", ownerId)).collect())).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query("taskEvents").withIndex("by_task", (q) => q.eq("taskId", ownerId)).collect())).toEqual([]);
    const rows = await t.query(api.threads.list, { projectId, includeArchived: true });
    expect(rows.some((row) => row.taskId === ownerId)).toBe(false);
    // The task that did not belong to this deletion keeps its own thread.
    expect(await t.run((ctx) => ctx.db.get(fixId))).not.toBeNull();
  });

  test("a running thread is refused: stop or archive it first", async () => {
    const { t, projectId, fixId } = await seed();
    await expect(t.mutation(api.threads.remove, { projectId, taskId: fixId })).rejects.toThrow(/running/);
    // Nothing was deleted by the refused call.
    expect(await t.run((ctx) => ctx.db.get(fixId))).not.toBeNull();
  });

  test("a conversation thread goes with its messages", async () => {
    const { t, projectId } = await seed();
    const { conversationId } = await t.mutation(api.threads.create, { projectId, title: "Planning" });
    await t.run((ctx) => ctx.db.insert("messages", { projectId, conversationId, authorType: "user", content: "hi" }));
    expect(await t.mutation(api.threads.remove, { projectId, conversationId })).toEqual({ removed: "conversation" });
    expect(await t.run((ctx) => ctx.db.get(conversationId))).toBeNull();
    expect(
      await t.run((ctx) => ctx.db.query("messages").withIndex("by_conversation", (q) => q.eq("conversationId", conversationId)).collect())
    ).toEqual([]);
    expect((await t.query(api.threads.list, { projectId, includeArchived: true })).some((row) => row.conversationId === conversationId)).toBe(false);
  });

  test("deleting needs exactly one thread, and the project it belongs to", async () => {
    const { t, projectId, ownerId } = await seed();
    const { conversationId } = await t.mutation(api.threads.create, { projectId });
    await expect(t.mutation(api.threads.remove, { projectId })).rejects.toThrow(/exactly one/);
    await expect(t.mutation(api.threads.remove, { projectId, taskId: ownerId, conversationId })).rejects.toThrow(/exactly one/);
    // A task's own chat cannot be deleted through the conversation path.
    const { conversation } = await t.run(async (ctx) => {
      const id = await ctx.db.insert("conversations", { projectId, status: "active", taskId: ownerId, createdAt: Date.now() });
      return { conversation: await ctx.db.get(id) };
    });
    await expect(t.mutation(api.threads.remove, { projectId, conversationId: conversation!._id })).rejects.toThrow(/task/);
  });
});


describe("what a thread turn knows about its task", () => {
  test("the answered message's task and status reach the chat turn", async () => {
    const { t, projectId, ownerId, fixId } = await seed();
    const done = await t.run((ctx) =>
      ctx.db.insert("messages", { projectId, taskId: ownerId, authorType: "user", content: "redesign the landing page" })
    );
    const running = await t.run((ctx) =>
      ctx.db.insert("messages", { projectId, taskId: fixId, authorType: "user", content: "and the empty state" })
    );
    // The turn derives this from the answered message, so a finished thread can
    // start a new task while a live one answers inside its own thread.
    expect(await t.query(internal.chatContext.getChatScope, { userMessageId: done })).toMatchObject({
      kind: "project",
      taskId: ownerId,
      taskStatus: "done",
    });
    expect(await t.query(internal.chatContext.getChatScope, { userMessageId: running })).toMatchObject({
      taskId: fixId,
      taskStatus: "running",
    });
  });
});


describe("a task started in a chat is a thread of its own", () => {
  test("Create task adds a task row and leaves the chat its own row", async () => {
    const { t, projectId } = await seed();
    const { conversationId } = await t.mutation(api.threads.create, { projectId, title: "Redesign Landing Page" });
    await t.run((ctx) => ctx.db.insert("messages", { projectId, conversationId, authorType: "user", content: "hi" }));
    const taskId = await t.run((ctx) =>
      ctx.db.insert("tasks", {
        projectId,
        command: "landing page",
        title: "Leka landing page",
        status: "queued",
        conversationId,
        updatedAt: Date.now(),
      })
    );
    await t.run((ctx) => syncTaskThread(ctx, taskId));

    // Two threads, as the sidebar shows them: the chat under "Threads", the
    // task under "Tasks". One never takes the other's row.
    const rows = await t.query(api.threads.list, { projectId, includeArchived: true });
    const chat = rows.find((row) => row.conversationId === conversationId && row.taskId === null);
    const task = rows.find((row) => row.taskId === taskId);
    expect(chat).toMatchObject({ kind: "conversation", title: "Redesign Landing Page", lifecycle: "idle" });
    expect(task).toMatchObject({ kind: "task", conversationId: null, title: "Leka landing page", lifecycle: "in_progress" });
    expect(rows.filter((row) => row.taskId === taskId || row.conversationId === conversationId)).toHaveLength(2);

    // The task's timeline is the task's own work: the chat stays in its thread
    // instead of showing up in both.
    await t.run((ctx) => ctx.db.insert("messages", { projectId, taskId, authorType: "user", content: "make it" }));
    const timeline = await t.query(api.messages.listByTask, { taskId });
    expect(timeline.map((row) => row.content)).toEqual(["make it"]);

    // The chat's own sync never overwrites the live task's state.
    await t.run((ctx) => syncConversationThread(ctx, conversationId));
    const after = await t.query(api.threads.list, { projectId, includeArchived: true });
    expect(after.find((row) => row.taskId === taskId)?.lifecycle).toBe("in_progress");
    expect(after.find((row) => row.taskId === taskId)?.conversationId).toBeNull();

    // Deleting the task leaves the chat and its history alone.
    await t.mutation(api.threads.remove, { projectId, taskId });
    expect(await t.run((ctx) => ctx.db.get(conversationId))).not.toBeNull();
    const kept = await t.query(api.threads.list, { projectId, includeArchived: true });
    expect(kept.some((row) => row.taskId === taskId)).toBe(false);
    expect(kept.some((row) => row.conversationId === conversationId)).toBe(true);
  });

  test("an unnamed chat keeps reading Chat while the task is named by its work", async () => {
    const { t, projectId } = await seed();
    // A thread started with "+" and no message yet has no name of its own; it
    // reads "Chat". Its first message names it (below).
    const { conversationId } = await t.mutation(api.threads.create, { projectId });
    const taskId = await t.run((ctx) =>
      ctx.db.insert("tasks", {
        projectId,
        command: "landing page",
        title: "Leka landing page",
        status: "queued",
        conversationId,
        updatedAt: Date.now(),
      })
    );
    await t.run((ctx) => syncTaskThread(ctx, taskId));

    const rows = await t.query(api.threads.list, { projectId });
    expect(rows.find((row) => row.conversationId === conversationId)?.title).toBe("Chat");
    expect(rows.find((row) => row.taskId === taskId)?.title).toBe("Leka landing page");
  });

  test("a thread started with + is named after its first request", async () => {
    const { t, projectId } = await seed();
    const { conversationId } = await t.mutation(api.threads.create, { projectId });
    const before = await t.query(api.threads.list, { projectId, includeArchived: true });
    expect(before.find((row) => row.conversationId === conversationId)?.title).toBe("Chat");

    await t.mutation(api.messages.send, {
      projectId,
      conversationId,
      content: "## Fix the checkout totals\n\nthe tax line bounces twice",
    });

    const after = await t.query(api.threads.list, { projectId, includeArchived: true });
    expect(after.find((row) => row.conversationId === conversationId)?.title).toBe("Fix the checkout totals");
    expect((await t.run((ctx) => ctx.db.get(conversationId)))?.title).toBe("Fix the checkout totals");
  });

  test("a rename stands and later messages never retitle the thread", async () => {
    const { t, projectId } = await seed();
    const { conversationId } = await t.mutation(api.threads.create, { projectId });
    await t.mutation(api.messages.send, { projectId, conversationId, content: "Fix the checkout totals" });
    await t.mutation(api.threads.rename, { conversationId, title: "Checkout work" });
    await t.mutation(api.messages.send, { projectId, conversationId, content: "Also the currency" });

    const rows = await t.query(api.threads.list, { projectId, includeArchived: true });
    expect(rows.find((row) => row.conversationId === conversationId)?.title).toBe("Checkout work");
  });

  test("syncIndex names an older chat from its first message", async () => {
    const { t, projectId } = await seed();
    const conversationId = await t.run(async (ctx) => {
      const id = await ctx.db.insert("conversations", { projectId, status: "active", createdAt: 600 });
      await ctx.db.insert("messages", {
        projectId,
        conversationId: id,
        authorType: "user",
        content: "Add dark mode to the settings page",
      });
      await ctx.db.insert("messages", { projectId, conversationId: id, authorType: "agent", content: "On it" });
      return id;
    });

    await t.mutation(api.threads.syncIndex, { projectId });

    const rows = await t.query(api.threads.list, { projectId, includeArchived: true });
    expect(rows.find((row) => row.conversationId === conversationId)?.title).toBe("Add dark mode to the settings page");
  });
});


describe("an index that wrote one row for a chat and its task splits", () => {
  /** The row an older sync wrote for both: the task took over the chat's row. */
  const mergedRow = (
    t: ReturnType<typeof convexTest>,
    conversationId: string,
    taskId: string,
    title: string
  ) =>
    t.run(async (ctx) => {
      const rows = (await ctx.db.query("threadIndex").collect()).filter(
        (row) => String(row.conversationId) === conversationId
      );
      for (const row of rows) await ctx.db.patch(row._id, { taskId: taskId as never, kind: "task", title });
    });

  /** The rows that name this chat, as the chat's own index read. */
  const chatRows = (t: ReturnType<typeof convexTest>, conversationId: string) =>
    t.run(async (ctx) =>
      (await ctx.db.query("threadIndex").collect()).filter((row) => String(row.conversationId) === conversationId)
    );

  test("syncIndex gives the chat a row of its own and keeps the task's", async () => {
    const { t, projectId } = await seed();
    const { conversationId } = await t.mutation(api.threads.create, { projectId, title: "Footer design" });
    const taskId = await t.run((ctx) =>
      ctx.db.insert("tasks", {
        projectId,
        command: "footer",
        title: "Footer CTA",
        status: "running",
        conversationId,
        updatedAt: Date.now(),
      })
    );
    await mergedRow(t, conversationId, taskId, "Footer design");
    expect(await chatRows(t, conversationId)).toHaveLength(1);

    await t.mutation(api.threads.syncIndex, { projectId });

    const rows = await t.query(api.threads.list, { projectId, includeArchived: true });
    expect(rows.find((row) => row.taskId === taskId)).toMatchObject({
      kind: "task",
      conversationId: null,
      title: "Footer CTA",
    });
    expect(rows.find((row) => row.conversationId === conversationId && row.taskId === null)).toMatchObject({
      kind: "conversation",
      title: "Footer design",
    });
    // One row still matches the chat, and it is the chat's own.
    const rowsOfChat = await chatRows(t, conversationId);
    expect(rowsOfChat).toHaveLength(1);
    expect(rowsOfChat[0].taskId).toBeUndefined();
  });

  test("the chat's own sync splits the row without waiting for the task", async () => {
    const { t, projectId } = await seed();
    const { conversationId } = await t.mutation(api.threads.create, { projectId, title: "Footer design" });
    const taskId = await t.run((ctx) =>
      ctx.db.insert("tasks", {
        projectId,
        command: "footer",
        title: "Footer CTA",
        status: "running",
        conversationId,
        updatedAt: Date.now(),
      })
    );
    await mergedRow(t, conversationId, taskId, "Footer design");

    expect(await t.run((ctx) => syncConversationThread(ctx, conversationId))).toBe("inserted");

    const rows = await t.query(api.threads.list, { projectId, includeArchived: true });
    expect(rows.find((row) => row.taskId === taskId)).toMatchObject({ kind: "task", conversationId: null });
    const rowsOfChat = await chatRows(t, conversationId);
    expect(rowsOfChat).toHaveLength(1);
    expect(rowsOfChat[0]).toMatchObject({ kind: "conversation", title: "Footer design" });
  });

  test("a legacy task-bound chat is listed as its task, once", async () => {
    const { t, projectId } = await seed();
    const { conversationId } = await t.mutation(api.threads.create, { projectId, title: "Design the footer" });
    const taskId = await t.run(async (ctx) => {
      const id = await ctx.db.insert("tasks", {
        projectId,
        command: "design the footer",
        title: "Design the footer",
        status: "running",
        conversationId,
        updatedAt: Date.now(),
      });
      // An older sync bound the conversation to its task this way.
      await ctx.db.patch(conversationId, { taskId: id });
      return id;
    });
    // `conversations.taskId` names a task whose chat this is (removed): the row
    // is the task's row, and the chat is never listed beside it.
    expect(await t.run((ctx) => syncConversationThread(ctx, conversationId))).toBe("inserted");
    const rows = await t.query(api.threads.list, { projectId, includeArchived: true });
    const mine = rows.filter((row) => row.taskId === taskId || row.conversationId === conversationId);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ taskId, title: "Design the footer", lifecycle: "in_progress" });
  });
});
