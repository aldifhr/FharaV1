/// <reference types="vite/client" />
import { runtimeTest } from "@fhara/runtime/test";
import { describe, expect, test } from "vitest";
import { api } from "@fhara/runtime/api";
import schema from "./schema";

/**
 * A project is a list of threads, not one chat. Every read the thread
 * workspace makes — messages, tasks, approvals, questions, events, files and
 * pins — belongs to the thread it asked for, and clearing a thread never
 * reaches another thread's history.
 */

const modules = import.meta.glob("./**/*.ts");

async function seed() {
  const t = runtimeTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const projectId = await ctx.db.insert("projects", { name: "P", workspacePath: "/tmp/p" });
    const mine = await ctx.db.insert("conversations", { projectId, kind: "project", status: "active", createdAt: 1 });
    const other = await ctx.db.insert("conversations", { projectId, kind: "project", status: "active", createdAt: 2 });
    const myTask = await ctx.db.insert("tasks", { projectId, conversationId: mine, title: "Mine", command: "do", status: "running" });
    const otherTask = await ctx.db.insert("tasks", { projectId, conversationId: other, title: "Other", command: "do", status: "running" });
    const myMessage = await ctx.db.insert("messages", { projectId, conversationId: mine, authorType: "user", content: "mine" });
    const otherMessage = await ctx.db.insert("messages", { projectId, conversationId: other, authorType: "user", content: "other" });
    const myApproval = await ctx.db.insert("approvals", {
      taskId: myTask,
      projectId,
      kind: "apply_changes",
      summary: "Mine",
      status: "pending",
    });
    const otherApproval = await ctx.db.insert("approvals", {
      taskId: otherTask,
      projectId,
      kind: "apply_changes",
      summary: "Other",
      status: "pending",
    });
    const myChange = await ctx.db.insert("fileChanges", {
      taskId: myTask,
      projectId,
      filePath: "a.ts",
      changeType: "modified",
      diff: "d",
    });
    await ctx.db.insert("fileChanges", { taskId: otherTask, projectId, filePath: "b.ts", changeType: "modified", diff: "d" });
    const myEvent = await ctx.db.insert("taskEvents", { taskId: myTask, projectId, type: "tool.started", payload: {} });
    await ctx.db.insert("taskEvents", { taskId: otherTask, projectId, type: "tool.started", payload: {} });
    return {
      projectId,
      mine,
      other,
      myTask,
      otherTask,
      myMessage,
      otherMessage,
      myApproval,
      otherApproval,
      myChange,
      myEvent,
    };
  });
  return { t, ...ids };
}

describe("thread scoping", () => {
  test("the timeline is the thread's own messages", async () => {
    const { t, mine, other, myMessage, otherMessage } = await seed();
    const rows = await t.query(api.messages.listByConversation, { conversationId: mine });
    expect(rows.map((row) => row._id)).toEqual([myMessage]);
    expect(rows.some((row) => row._id === otherMessage)).toBe(false);
    expect(await t.query(api.messages.listByConversation, { conversationId: other })).toHaveLength(1);
  });

  test("the thread's tasks are the tasks it started", async () => {
    const { t, mine, myTask } = await seed();
    const rows = await t.query(api.tasks.listByConversation, { conversationId: mine });
    expect(rows.map((row) => row._id)).toEqual([myTask]);
  });

  test("approvals and the decision tray belong to the thread that raised them", async () => {
    const { t, projectId, mine, myApproval, otherApproval } = await seed();
    const pending = await t.query(api.approvals.listPendingForConversation, { conversationId: mine });
    expect(pending.map((row) => row._id)).toEqual([myApproval]);
    expect(pending.some((row) => row._id === otherApproval)).toBe(false);
    const tray = await t.query(api.shell.decisionsForThread, { projectId, conversationId: mine });
    expect(tray?.approvals.map((row) => row._id)).toEqual([myApproval]);
  });

  test("events and file changes are the thread's own work", async () => {
    const { t, mine, myEvent, myChange } = await seed();
    const events = await t.query(api.taskEvents.listByConversation, { conversationId: mine });
    expect(events.map((row) => row._id)).toEqual([myEvent]);
    const files = await t.query(api.fileChanges.listByConversation, { conversationId: mine });
    expect(files.map((row) => row._id)).toEqual([myChange]);
    expect(files.map((row) => row.filePath)).toEqual(["a.ts"]);
  });

  test("clearing a thread deletes that thread's messages and keeps another thread's", async () => {
    const { t, projectId, mine, myMessage, otherMessage } = await seed();
    expect(await t.mutation(api.conversations.clearThread, { projectId, conversationId: mine })).toEqual({ deletedMessages: 1 });
    expect(await t.run((ctx) => ctx.db.get(myMessage))).toBeNull();
    expect(await t.run((ctx) => ctx.db.get(otherMessage))).not.toBeNull();
    // The thread stays open: clearing is not closing.
    expect((await t.run((ctx) => ctx.db.get(mine)))?.status).toBe("active");
  });

  test("pins are per thread and survive another thread's reads", async () => {
    const { t, mine, other, myMessage } = await seed();
    await t.mutation(api.messages.togglePin, { messageId: myMessage, pinned: true });
    expect((await t.query(api.pins.listForConversation, { conversationId: mine })).map((row) => row._id)).toEqual([myMessage]);
    expect(await t.query(api.pins.listForConversation, { conversationId: other })).toHaveLength(0);
  });
});
