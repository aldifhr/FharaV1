import { describe, expect, it } from "vitest";
import { applyPlanningHints, ensureRequiredSubtasks } from "@/orchestrator/planner";
import { routeCapability } from "@/orchestrator/capabilities";
import { classifyCommand } from "@/orchestrator/classifier";
import type { AgentDefinition, ExecutionPlan } from "@/orchestrator/types";

/**
 * The CTO is the single planning authority and the reviewer of a finished
 * task. The plan's review node must therefore be served by the CTO, not by
 * the implementer (Backend) or QA, and the CTO must still be read-only.
 */

const cto: AgentDefinition = {
  _id: "cto",
  name: "CTO",
  role: "cto",
  capabilities: ["architecture", "research", "code-review"],
  priority: 9,
};
const backend: AgentDefinition = {
  _id: "be",
  name: "Backend Dev",
  role: "backend",
  capabilities: ["backend-development", "code-review"],
  priority: 8,
};
const qa: AgentDefinition = {
  _id: "qa",
  name: "QA",
  role: "qa",
  capabilities: ["browser-testing", "code-review"],
  priority: 7,
};
const team = [cto, backend, qa];

const plan: ExecutionPlan = {
  version: 1,
  goal: "Guard the API route",
  strategy: "single",
  requiresApproval: true,
  maxConcurrency: 1,
  subtasks: [
    {
      key: "impl",
      title: "Add the auth guard",
      description: "Reject unauthenticated requests",
      kind: "code_change",
      capability: "backend-development",
      dependencies: [],
      order: 0,
      allowedPaths: ["apps/api"],
    },
  ],
};

describe("the CTO reviews the finished work", () => {
  it("routes an always-review plan's review node to the CTO", () => {
    const gated = ensureRequiredSubtasks(plan, team);
    const review = gated.subtasks.find((subtask) => subtask.kind === "review");
    expect(review?.capability).toBe("code-review");
    expect(routeCapability(review!.capability, team)?._id).toBe("cto");
  });

  it("adds the review node for risky work and routes it to the CTO", () => {
    const command = "add oauth login to the API";
    const gated = applyPlanningHints(plan, team, {
      command,
      classification: classifyCommand(command),
      policy: { reviewMode: "auto", qaMode: "never" },
    });
    const review = gated.subtasks.find((subtask) => subtask.kind === "review");
    expect(review).toBeDefined();
    expect(routeCapability(review!.capability, team)?._id).toBe("cto");
  });

  it("still never hands the review role implementation work", () => {
    expect(routeCapability("backend-development", [cto])).toBeNull();
  });
});
