// The thread's flow, derived from backend rows only: a step reads done when the
// work behind it finished, never before. Pure rule in apps/web/lib/threadFlow.ts.
import test from "node:test";
import assert from "node:assert/strict";
import { threadFlow, threadFlowProgress } from "../../lib/threadFlow.ts";

const base = { status: "running", hasRequest: true, assignedCount: 3, subtasks: [], approvals: [] };
const stateOf = (flow, id) => flow.steps.find((step) => step.id === id)?.state;

test("a running task: decision made, execution active, nothing claimed early", () => {
  const flow = threadFlow(base);
  assert.equal(stateOf(flow, "instruction"), "done");
  assert.equal(stateOf(flow, "decision"), "done");
  assert.equal(stateOf(flow, "agents"), "done");
  assert.equal(stateOf(flow, "execution"), "active");
  // No QA/review pass has been planned yet: never shown as done.
  assert.equal(stateOf(flow, "verification"), "todo");
  assert.equal(stateOf(flow, "approval"), "todo");
  assert.equal(stateOf(flow, "completed"), "todo");
  assert.equal(flow.failed, false);
});

test("verification and approval only read done from their own rows", () => {
  const flow = threadFlow({
    ...base,
    status: "needs_approval",
    subtasks: [
      { kind: "code_change", status: "completed" },
      { kind: "qa", status: "completed" },
    ],
    approvals: [{ status: "pending" }],
  });
  assert.equal(stateOf(flow, "execution"), "done");
  assert.equal(stateOf(flow, "verification"), "done");
  assert.equal(stateOf(flow, "approval"), "waiting");
  assert.equal(stateOf(flow, "completed"), "todo");
});

test("a parked QA pass waits on the user, and a finished task completes", () => {
  const parked = threadFlow({
    ...base,
    status: "waiting_input",
    subtasks: [{ kind: "review", status: "waiting_approval" }],
    approvals: [],
  });
  assert.equal(stateOf(parked, "verification"), "waiting");

  const done = threadFlow({
    ...base,
    status: "done",
    subtasks: [
      { kind: "code_change", status: "completed" },
      { kind: "qa", status: "completed" },
    ],
    approvals: [{ status: "approved" }],
  });
  assert.equal(stateOf(done, "approval"), "done");
  assert.equal(stateOf(done, "completed"), "done");
  assert.equal(threadFlowProgress(done.steps).done, 7);
});

test("a failed run fails its stages instead of looking finished", () => {
  const flow = threadFlow({
    ...base,
    status: "failed",
    subtasks: [{ kind: "code_change", status: "failed" }],
  });
  assert.equal(flow.failed, true);
  assert.equal(stateOf(flow, "execution"), "failed");
  assert.equal(stateOf(flow, "completed"), "failed");
  assert.notEqual(stateOf(flow, "completed"), "done");
});

test("a finished task with no approval row says the step was not needed", () => {
  const flow = threadFlow({ ...base, status: "done", subtasks: [{ kind: "code_change", status: "completed" }] });
  assert.equal(stateOf(flow, "approval"), "skipped");
  // No QA/review pass was recorded, so verification is not counted as done.
  assert.equal(stateOf(flow, "verification"), "active");
  assert.equal(threadFlowProgress(flow.steps).done, 6);
});

test("a failed stage ends the flow: the steps after it were never reached", () => {
  const flow = threadFlow({
    ...base,
    status: "failed",
    subtasks: [
      { kind: "code_change", status: "failed" },
      { kind: "qa", status: "completed" },
    ],
    approvals: [{ status: "approved" }],
  });
  assert.equal(stateOf(flow, "execution"), "failed");
  assert.equal(stateOf(flow, "verification"), "unreached");
  assert.equal(stateOf(flow, "approval"), "unreached");
  assert.equal(stateOf(flow, "completed"), "failed");
  assert.equal(threadFlowProgress(flow.steps).done, 3);
});

test("a failed QA pass fails at verification, and the run stops there", () => {
  const flow = threadFlow({
    ...base,
    status: "failed",
    subtasks: [
      { kind: "code_change", status: "completed" },
      { kind: "review", status: "failed" },
    ],
  });
  assert.equal(stateOf(flow, "execution"), "done");
  assert.equal(stateOf(flow, "verification"), "failed");
  assert.equal(stateOf(flow, "approval"), "unreached");
  assert.equal(stateOf(flow, "completed"), "failed");
});
