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
