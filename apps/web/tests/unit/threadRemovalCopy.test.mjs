import { test } from "node:test";
import assert from "node:assert/strict";
import { threadDeleteRequest } from "../../lib/threadRemovalCopy.ts";

test("a row that opens a task is deleted as a task, with its thread", () => {
  const request = threadDeleteRequest({ taskId: "t1", title: "Leka landing page" });
  assert.equal(request.title, "Delete this task?");
  assert.equal(request.confirmLabel, "Delete task");
  assert.match(request.message, /Leka landing page/);
  assert.match(request.message, /with its thread/);
  assert.match(request.message, /archiving keeps it instead/i);
});

test("a row with no task is deleted as a thread", () => {
  const request = threadDeleteRequest({ taskId: null, title: "Planning" });
  assert.equal(request.title, "Delete this thread?");
  assert.equal(request.confirmLabel, "Delete thread");
  assert.match(request.message, /Planning/);
  // Nothing about a task: there is none behind this row.
  assert.doesNotMatch(request.message, /task/);
});

test("an unnamed row is named by what it is", () => {
  assert.match(threadDeleteRequest({ taskId: "t1", title: "  " }).message, /^This task/);
  assert.match(threadDeleteRequest({ taskId: null, title: "" }).message, /^This thread/);
});
