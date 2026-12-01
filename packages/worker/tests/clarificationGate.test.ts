import { describe, expect, it } from "vitest";
import { planningPrompt } from "@/prompts/planner";
import { classifyCommand } from "@/orchestrator/classifier";
import { createSharedTaskContext } from "@/orchestrator/taskContext";
import { clarificationGate } from "@/services/runner/clarificationGate";
import type { ExecutionPlan } from "@/types";
import { createFakeApi, createRunnerDeps, testPolicy } from "./helpers";

/** Plan 068: the planner asks, the runner parks, the answer is binding. */

const plan = (needsClarification?: ExecutionPlan["needsClarification"]): ExecutionPlan => ({
  version: 1,
  goal: "Redesign the footer",
  strategy: "single",
  requiresApproval: false,
  maxConcurrency: 1,
  ...(needsClarification ? { needsClarification } : {}),
  subtasks: [{
    key: "redesign",
    title: "Redesign",
    description: "Change the footer",
    kind: "code_change",
    capability: "frontend-development",
    dependencies: [],
    order: 0,
  }],
});

const context = () => createSharedTaskContext({
  taskId: "task-1",
  projectId: "project-1",
  originalRequest: "redesign footer and layout",
  title: "Redesign footer",
  classification: classifyCommand("redesign footer and layout"),
});

describe("plan 068 clarification prompt", () => {
  it("shows already-answered criteria and asks for recommendations when criteria are missing", () => {
    const shared = context();
    shared.decisions = [{
      decision: "user_answer",
      reason: "footer must use three columns",
      fromAgent: "user",
      createdAt: 1,
    }];
    const prompt = planningPrompt({
      command: "redesign footer and layout",
      classification: shared.classification,
      policy: testPolicy({}),
      capabilityList: "frontend-development: Frontend",
      userAnswers: shared.decisions.map((decision) => decision.reason),
    });
    expect(prompt).toContain("User acceptance criteria");
    expect(prompt).toContain("footer must use three columns");
    expect(prompt).toContain("(Recommended)");
    expect(prompt).toContain("never ask again");
  });
});

describe("plan 068 clarification gate", () => {
  it("parks with recommended options before any work", async () => {
    const pauses: Array<{ question: string; options?: string[] }> = [];
    const { api } = createFakeApi({
      pauseForInput: async (input: { question: string; options?: string[] }) => {
        pauses.push(input);
        return { applied: true, status: "waiting_input" as const };
      },
    });
    const deps = createRunnerDeps({ api, policy: testPolicy({}), workspaceRoot: "/workspace" });
    const blocked = await clarificationGate({
      deps,
      taskId: "task-1",
      projectId: "project-1",
      planVersion: 1,
      plan: plan([{ question: "Which footer layout?", options: ["(Recommended) Three columns", "Two columns"] }]),
      sharedContext: context(),
    });
    expect(blocked).toBe(true);
    expect(pauses).toHaveLength(1);
    expect(pauses[0].options).toEqual(["(Recommended) Three columns", "Two columns"]);
  });

  it("does not ask when the user already answered", async () => {
    let calls = 0;
    const { api } = createFakeApi({
      pauseForInput: async () => {
        calls += 1;
        return { applied: true, status: "waiting_input" as const };
      },
    });
    const shared = context();
    shared.decisions = [{ decision: "user_answer", reason: "two columns", createdAt: 1 }];
    const deps = createRunnerDeps({ api, policy: testPolicy({}), workspaceRoot: "/workspace" });
    expect(await clarificationGate({
      deps,
      taskId: "task-1",
      projectId: "project-1",
      planVersion: 1,
      plan: plan([{ question: "Which footer layout?" }]),
      sharedContext: shared,
    })).toBe(false);
    expect(calls).toBe(0);
  });

  it("is a no-op without clarification questions", async () => {
    let calls = 0;
    const { api } = createFakeApi({
      pauseForInput: async () => {
        calls += 1;
        return { applied: true, status: "waiting_input" as const };
      },
    });
    const deps = createRunnerDeps({ api, policy: testPolicy({}), workspaceRoot: "/workspace" });
    expect(await clarificationGate({
      deps,
      taskId: "task-1",
      projectId: "project-1",
      planVersion: 1,
      plan: plan(),
      sharedContext: context(),
    })).toBe(false);
    expect(calls).toBe(0);
  });
});
