import { test } from "node:test";
import assert from "node:assert/strict";
import {
  boardOrder,
  boardSummary,
  boardTaskHref,
  canReassign,
  evidenceLine,
  groupBoard,
  progressLine,
} from "../../lib/taskBoardModel.ts";

const task = (over = {}) => ({
  id: over.id ?? "t1",
  title: "Redesign the dashboard",
  description: "make it modern",
  column: "running",
  status: "running",
  priority: "normal",
  phase: null,
  assigned: [],
  thread: { conversationId: null, taskId: over.id ?? "t1" },
  parentTaskId: null,
  requirements: [],
  progress: { done: 0, total: 0, failed: 0, running: 0 },
  evidence: { changedFiles: 0, files: [], qaTotal: 0, qaPassed: 0 },
  error: null,
  blockedReason: null,
  warning: null,
  dueAt: null,
  sprint: null,
  createdAt: 0,
  updatedAt: 0,
  ...over,
});

test("groupBoard keeps every column, in order, with what wants you first", () => {
  const groups = groupBoard([
    task({ id: "a", column: "running", updatedAt: 10 }),
    task({ id: "b", column: "in_review", updatedAt: 1 }),
    task({ id: "c", column: "running", updatedAt: 5 }),
    task({ id: "d", column: "blocked", updatedAt: 9 }),
  ]);
  assert.deepEqual(
    groups.map((group) => group.id),
    ["pending", "ready", "running", "in_review", "blocked", "completed", "failed", "cancelled"]
  );
  // Two rows in one column: newest activity first.
  assert.deepEqual(groups.find((g) => g.id === "running").rows.map((r) => r.id), ["a", "c"]);
  assert.deepEqual(groups.find((g) => g.id === "in_review").rows.map((r) => r.id), ["b"]);
  assert.equal(groups.find((g) => g.id === "in_review").wantsYou, true);
  assert.equal(groups.find((g) => g.id === "running").wantsYou, false);
  // An empty column still exists: the board is a place, not a filter.
  assert.deepEqual(groups.find((g) => g.id === "failed").rows, []);
  assert.deepEqual(groupBoard(undefined).map((g) => g.id).length, 8);
});

test("boardOrder: what wants you first, then the newest activity", () => {
  const rows = [
    task({ id: "old", column: "completed", updatedAt: 1 }),
    task({ id: "new", column: "running", updatedAt: 100 }),
    task({ id: "blocked", column: "blocked", updatedAt: 2 }),
  ].sort(boardOrder);
  assert.deepEqual(rows.map((r) => r.id), ["blocked", "new", "old"]);
});

test("boardSummary counts the overview without a second source of truth", () => {
  const summary = boardSummary([
    task({ column: "running", progress: { done: 2, total: 4, failed: 0, running: 1 }, evidence: { changedFiles: 1, files: [], qaTotal: 1, qaPassed: 1 } }),
    task({ id: "t2", column: "in_review", progress: { done: 1, total: 2, failed: 1, running: 0 }, evidence: { changedFiles: 0, files: [], qaTotal: 0, qaPassed: 0 } }),
    task({ id: "t3", column: "completed" }),
    task({ id: "t4", column: "failed" }),
    task({ id: "t5", column: "pending" }),
  ]);
  assert.deepEqual(summary, {
    total: 5,
    active: 2,
    needsYou: 1,
    completed: 1,
    failed: 1,
    qaPassed: 1,
    qaTotal: 1,
    stepsDone: 3,
    stepsTotal: 6,
  });
  assert.equal(boardSummary(undefined).total, 0);
});

test("a task opens its own thread, not the chat it was asked in", () => {
  assert.equal(boardTaskHref("p1", task({ id: "t9" })), "/project/p1/thread/t9");
  assert.equal(
    boardTaskHref("p1", task({ id: "t9", thread: { conversationId: "c2", taskId: "t9" } })),
    "/project/p1/thread/t9"
  );
});

test("only a task the run has not claimed, or that is parked, can be reassigned", () => {
  assert.equal(canReassign({ status: "queued" }), true);
  assert.equal(canReassign({ status: "paused" }), true);
  assert.equal(canReassign({ status: "needs_approval" }), true);
  assert.equal(canReassign({ status: "waiting_input" }), true);
  assert.equal(canReassign({ status: "running" }), false);
  assert.equal(canReassign({ status: "done" }), false);
});

test("progress and evidence lines never claim more than the rows do", () => {
  assert.equal(progressLine({ progress: { done: 0, total: 0, failed: 0, running: 0 } }), "No steps yet");
  assert.equal(progressLine({ progress: { done: 2, total: 5, failed: 0, running: 1 } }), "2/5 steps");
  assert.equal(progressLine({ progress: { done: 2, total: 5, failed: 1, running: 0 } }), "2/5 steps · 1 failed");
  assert.equal(evidenceLine({ evidence: { changedFiles: 0, files: [], qaTotal: 0, qaPassed: 0 } }), "No files yet · no QA yet");
  assert.equal(
    evidenceLine({ evidence: { changedFiles: 1, files: ["a.ts"], qaTotal: 2, qaPassed: 1 } }),
    "1 file · QA 1/2"
  );
});
