// Thread lifecycle (thread workspace): the state a thread row shows is derived
// from what the backend recorded, never a second status column. The rule lives in
// apps/api/functions/lib/threadLifecycle.ts so the backend list and this UI
// cannot disagree.
import test from "node:test";
import assert from "node:assert/strict";
import { LIFECYCLE_LABEL, reviewRequired, threadLifecycle } from "../../../api/functions/lib/threadLifecycle.ts";

const row = (over = {}) => ({ status: "idle", needsYou: false, ...over });

test("lifecycle: only a verified done reads completed", () => {
  assert.equal(threadLifecycle(row({ status: "done" })), "completed");
  // An agent that stopped replying is not a completed thread.
  assert.equal(threadLifecycle(row({ status: "running" })), "in_progress");
  assert.equal(threadLifecycle(row({ status: "queued" })), "in_progress");
  assert.equal(threadLifecycle(row()), "idle");
});

test("lifecycle: a decision the user owns waits for the user, not 'in progress'", () => {
  assert.equal(threadLifecycle(row({ status: "needs you", needsYou: true })), "waiting_for_user");
  assert.equal(threadLifecycle(row({ status: "paused" })), "waiting_for_user");
  // A provider hold waits on something that is not the user.
  assert.equal(threadLifecycle(row({ status: "held" })), "held");
});

test("lifecycle: failed kinds are one state, and archiving wins", () => {
  for (const status of ["failed", "rejected", "blocked", "cancelled"]) {
    assert.equal(threadLifecycle(row({ status })), "failed");
  }
  assert.equal(threadLifecycle(row({ status: "done", archived: true })), "archived");
  assert.equal(threadLifecycle(row({ status: "running", archived: true })), "archived");
});

test("lifecycle: every state has a label", () => {
  for (const state of ["idle", "in_progress", "waiting_for_user", "held", "completed", "failed", "archived"]) {
    assert.equal(typeof LIFECYCLE_LABEL[state], "string");
    assert.ok(LIFECYCLE_LABEL[state].length > 0);
  }
});

test("review required: only a review/QA pass parked on the user", () => {
  assert.equal(reviewRequired([{ kind: "code_change", status: "completed" }]), false);
  assert.equal(reviewRequired([{ kind: "review", status: "waiting_approval" }]), true);
  assert.equal(reviewRequired([{ kind: "qa", status: "waiting_approval" }]), true);
  assert.equal(reviewRequired([{ kind: "review", status: "completed" }]), false);
  assert.equal(reviewRequired(undefined), false);
});
