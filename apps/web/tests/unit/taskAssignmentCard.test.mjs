import { test } from "node:test";
import assert from "node:assert/strict";
import { assignmentCardFromTask } from "../../lib/taskAssignmentCard.ts";

test("builds an assignment card from a linked task when no card was stored", () => {
  assert.deepEqual(
    assignmentCardFromTask(
      {
        _id: "tasks:1",
        title: "Inspect the repository",
        assignedAgentIds: ["agents:backend", "agents:missing"],
      },
      [{ _id: "agents:backend", name: "Riley", role: "Backend" }],
    ),
    {
      kind: "assignment",
      data: {
        taskId: "tasks:1",
        title: "Inspect the repository",
        assignees: [{ agentId: "agents:backend", name: "Riley", role: "Backend" }],
      },
    },
  );
});

test("does not create an assignment card without a linked task", () => {
  assert.equal(assignmentCardFromTask(undefined, []), null);
});

test("does not duplicate an assignment card already present for the linked task", () => {
  assert.equal(
    assignmentCardFromTask(
      { _id: "tasks:1", title: "Inspect the repository", assignedAgentIds: [] },
      [],
      [{ card: { kind: "assignment", data: { taskId: "tasks:1" } } }],
    ),
    null,
  );
});

test("keeps the task fallback when the existing assignment card belongs to another task", () => {
  const card = assignmentCardFromTask(
    { _id: "tasks:1", title: "Inspect the repository", assignedAgentIds: [] },
    [],
    [{ card: { kind: "assignment", data: { taskId: "tasks:2" } } }],
  );
  assert.equal(card?.data.taskId, "tasks:1");
});

test("does not duplicate a fallback card when an assignment card exists for the same request", () => {
  assert.equal(
    assignmentCardFromTask(
      { _id: "tasks:1", title: "Fix the navbar", assignedAgentIds: [] },
      [],
      [{
        replyToMessageId: "messages:user",
        card: { kind: "assignment", data: { taskId: "tasks:2" } },
      }],
      "messages:user",
    ),
    null,
  );
});

test("keeps a fallback card when an assignment card belongs to another request", () => {
  const card = assignmentCardFromTask(
    { _id: "tasks:1", title: "Fix the navbar", assignedAgentIds: [] },
    [],
    [{
      replyToMessageId: "messages:other-user",
      card: { kind: "assignment", data: { taskId: "tasks:2" } },
    }],
    "messages:user",
  );
  assert.equal(card?.data.taskId, "tasks:1");
});
