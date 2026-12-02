import { test } from "node:test";
import assert from "node:assert/strict";
import { taskThreadTarget } from "../../lib/taskThreadTarget.ts";

const task = (id, status, at, conversationId) => ({ _id: id, _creationTime: at, title: `task ${id}`, status, conversationId });

test("the menu opens this chat's newest open task", () => {
  const tasks = [
    task("a", "running", 1, "conv1"),
    task("b", "queued", 4, "conv1"),
    task("c", "done", 9, "conv1"),
    task("d", "running", 7, "conv2"),
  ];
  assert.equal(taskThreadTarget(tasks, "conv1")?._id, "b");
});

test("a chat whose tasks all closed opens the newest of them", () => {
  const tasks = [task("a", "done", 2, "conv1"), task("b", "failed", 5, "conv1")];
  assert.equal(taskThreadTarget(tasks, "conv1")?._id, "b");
});

test("tasks with no conversation count as this chat's own, and none is null", () => {
  const tasks = [task("a", "running", 2, "conv2"), task("b", "paused", 3)];
  assert.equal(taskThreadTarget(tasks, "conv1")?._id, "b");
  assert.equal(taskThreadTarget([task("a", "running", 1, "conv2")], "conv1"), null);
  assert.equal(taskThreadTarget(undefined, "conv1"), null);
});

test("with no conversation named, the newest open task of the project is the pick", () => {
  const tasks = [task("a", "done", 9, "conv1"), task("b", "running", 2, "conv2")];
  assert.equal(taskThreadTarget(tasks, null)?._id, "b");
});
