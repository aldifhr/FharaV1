// The sidebar's two thread lists: which rows are task threads and which are
// conversations, and that both keep the index's order.
import { test } from "node:test";
import assert from "node:assert/strict";
import { threadGroupOf, threadGroupRows } from "../../lib/threadGroups.ts";

const rows = [
  { id: "a", kind: "conversation" },
  { id: "b", kind: "task" },
  { id: "c", kind: "task" },
  { id: "d", kind: "team" },
];

test("a task's thread is a task, and anything else a thread", () => {
  assert.equal(threadGroupOf({ kind: "task" }), "tasks");
  assert.equal(threadGroupOf({ kind: "conversation" }), "threads");
  assert.equal(threadGroupOf({ kind: "team" }), "threads");
});

test("the task list keeps the index's order", () => {
  assert.deepEqual(
    threadGroupRows(rows, "tasks").map((row) => row.id),
    ["b", "c"]
  );
});

test("the thread list keeps conversations and team threads together", () => {
  assert.deepEqual(
    threadGroupRows(rows, "threads").map((row) => row.id),
    ["a", "d"]
  );
});

test("every row lands in exactly one list", () => {
  const split = [...threadGroupRows(rows, "tasks"), ...threadGroupRows(rows, "threads")];
  assert.equal(split.length, rows.length);
  assert.deepEqual(
    split.map((row) => row.id).sort(),
    rows.map((row) => row.id).sort()
  );
});

test("no rows gives two empty lists", () => {
  assert.deepEqual(threadGroupRows([], "tasks"), []);
  assert.deepEqual(threadGroupRows([], "threads"), []);
});
