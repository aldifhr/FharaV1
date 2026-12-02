import { test } from "node:test";
import assert from "node:assert/strict";
import { homeRowActive } from "../../lib/sidebarActiveRow.ts";

test("Home is the thread list, and a thread has its own lit row instead", () => {
  const home = "/project/p1";
  assert.equal(homeRowActive({ pathname: home, projectId: "p1", threadOpen: false }), true);
  // The row clicked in the list: the thread's own address must not light Home
  // as well, or two rows read as active at once.
  assert.equal(homeRowActive({ pathname: `${home}/thread/t1`, projectId: "p1", threadOpen: true }), false);
  assert.equal(homeRowActive({ pathname: `${home}/thread/c1/t1`, projectId: "p1", threadOpen: true }), false);
  // A `?task=` link or a hand-off opens a thread on the project page.
  assert.equal(homeRowActive({ pathname: home, projectId: "p1", threadOpen: true }), false);
});

test("Tasks, the inbox and the other pages keep Home unlit", () => {
  assert.equal(homeRowActive({ pathname: "/project/p1/tasks", projectId: "p1", threadOpen: false }), false);
  assert.equal(homeRowActive({ pathname: "/inbox", projectId: "p1", threadOpen: false }), false);
  assert.equal(homeRowActive({ pathname: "/runs", projectId: "p1", threadOpen: false }), false);
});

test("the combined Overview lights Home on its own address only", () => {
  assert.equal(homeRowActive({ pathname: "/", threadOpen: false }), true);
  assert.equal(homeRowActive({ pathname: "/inbox", threadOpen: false }), false);
  assert.equal(homeRowActive({ pathname: "/", projectId: "p2", threadOpen: false }), false);
});
