import { test } from "node:test";
import assert from "node:assert/strict";
import { compareThreads, threadHref, threadLinkView, threadTarget } from "../../lib/threadTree.ts";

let seq = 0;
const row = (over = {}) => {
  seq += 1;
  return {
    id: `r${seq}`,
    kind: "task",
    taskId: `t${seq}`,
    conversationId: null,
    ownerTaskId: null,
    title: `Thread ${seq}`,
    status: "running",
    needsYou: false,
    unread: false,
    branchName: null,
    lastActivityAt: 1000 + seq,
    projectId: "p1",
    projectName: "Alpha",
    ...over,
  };
};

test("sort: newest first, ties by title then id, no timestamp sinks", () => {
  const a = row({ id: "a", title: "B", lastActivityAt: 5 });
  const b = row({ id: "b", title: "A", lastActivityAt: 5 });
  const c = row({ id: "c", title: "Z", lastActivityAt: 9 });
  const d = row({ id: "d", title: "A", lastActivityAt: 0 });
  const e = row({ id: "e", title: "A", lastActivityAt: 5 });
  assert.deepEqual([a, b, c, d, e].sort(compareThreads).map((r) => r.id), ["c", "b", "e", "a", "d"]);
  assert.ok(compareThreads(d, a) > 0);
});

test("threadHref: a thread has its own URL; a task inside it one segment more", () => {
  assert.equal(threadHref({ projectId: "p1", taskId: "t9", conversationId: null }), "/project/p1/thread/t9");
  assert.equal(threadHref({ projectId: "p1", taskId: null, conversationId: "c2" }), "/project/p1/thread/c2");
  assert.equal(threadHref({ projectId: "p1", taskId: "t9", conversationId: "c2" }), "/project/p1/thread/c2/t9");
  assert.equal(threadHref({ projectId: "p1", taskId: null, conversationId: null }), "/project/p1");
});

test("threadTarget: the address bar names the thread that is open", () => {
  const task = { kind: "task", projectId: "p1", personal: false, taskChat: false, status: "running" };
  const conversation = { kind: "conversation", projectId: "p1", personal: false, taskChat: false, status: "active" };
  // The project page itself opens no thread.
  assert.deepEqual(threadTarget("p1", {}, undefined, undefined), { view: "found", selected: null });
  // One thread span: a task, or a project conversation.
  assert.deepEqual(threadTarget("p1", { threadId: "t1" }, task, undefined), {
    view: "found",
    selected: { taskId: "t1", conversationId: null },
  });
  assert.deepEqual(threadTarget("p1", { threadId: "c2" }, conversation, undefined), {
    view: "found",
    selected: { taskId: null, conversationId: "c2" },
  });
  // Still resolving, then nothing this project has.
  assert.equal(threadTarget("p1", { threadId: "t1" }, undefined, undefined).view, "loading");
  assert.equal(threadTarget("p1", { threadId: "t1" }, null, undefined).view, "not_found");
  // A task inside a thread keeps both ids: the row the sidebar highlights.
  assert.deepEqual(threadTarget("p1", { threadId: "c2", taskId: "t9" }, conversation, task), {
    view: "found",
    selected: { taskId: "t9", conversationId: "c2" },
  });
  // A task with a thread of its own has no conversation behind it.
  assert.deepEqual(threadTarget("p1", { threadId: "t9", taskId: "t9" }, task, task), {
    view: "found",
    selected: { taskId: "t9", conversationId: null },
  });
  // The task span must name this project's task, and both spans must resolve.
  assert.equal(threadTarget("p1", { threadId: "c2", taskId: "t9" }, conversation, undefined).view, "loading");
  assert.equal(threadTarget("p1", { threadId: "c2", taskId: "t9" }, conversation, conversation).view, "not_found");
  assert.equal(threadTarget("p1", { threadId: "c2", taskId: "t9" }, conversation, { ...task, projectId: "p2" }).view, "not_found");
});

test("deep link view: task, conversation, or not found", async () => {
  const row = (extra) => ({ kind: "task", projectId: "p1", personal: false, taskChat: false, status: "running", ...extra });
  assert.equal(threadLinkView("p1", undefined), "loading");
  assert.equal(threadLinkView("p1", row()), "task");
  assert.equal(threadLinkView("p1", row({ kind: "conversation", status: "active" })), "conversation");
  assert.equal(threadLinkView("p1", row({ kind: "conversation", status: "closed" })), "conversation");
  // Unknown id, another project's thread, a personal chat, a task's own chat.
  assert.equal(threadLinkView("p1", null), "not_found");
  assert.equal(threadLinkView("p1", row({ projectId: null })), "not_found");
  assert.equal(threadLinkView("p1", row({ kind: "conversation", projectId: null })), "not_found");
  assert.equal(threadLinkView("p1", row({ kind: "conversation", personal: true })), "not_found");
  assert.equal(threadLinkView("p1", row({ kind: "conversation", taskChat: true })), "not_found");
});
