import { describe, it, expect } from "vitest";
import { applyPlanningHints, heuristicPlan } from "@/orchestrator/planner";
import { classifyCommand } from "@/orchestrator/classifier";
import { loadPolicy } from "@/orchestrator/policy";
import type { AgentDefinition } from "@/orchestrator/types";

const frontend: AgentDefinition = { _id: "f", name: "Frontend", role: "frontend", capabilities: ["frontend-development"] };
const backend: AgentDefinition = { _id: "b", name: "Backend", role: "backend", capabilities: ["backend-development"] };
const reviewer: AgentDefinition = { _id: "r", name: "Reviewer", role: "cto", capabilities: ["code-review", "architecture"] };
const qa: AgentDefinition = { _id: "q", name: "QA", role: "qa", capabilities: ["browser-testing"] };

const policy = loadPolicy();

describe("phase6 progressive planning: scenario A (simple task)", () => {
  it("simple backend task: single code_change node, strategy direct, zero review/QA nodes", () => {
    const command = "fix the api endpoint validation";
    const plan = heuristicPlan({
      command,
      classification: classifyCommand(command),
      agents: [backend, reviewer, qa],
      policy,
    });
    expect(plan.strategy).toBe("direct");
    expect(plan.subtasks).toHaveLength(1);
    expect(plan.subtasks[0].kind).toBe("code_change");
    expect(plan.subtasks.some((s) => s.kind === "review")).toBe(false);
    expect(plan.subtasks.some((s) => s.kind === "qa")).toBe(false);
  });

  it("simple UI task under the default qaMode=auto gets browser QA but no review", () => {
    expect(policy.qaMode).toBe("auto");
    const command = "fix the dashboard button";
    // Plan 019/085: the capability is the LLM classifier's decision over the
    // registry; the deterministic text layer names none. Supply the UI
    // capability the semantic classifier would return.
    const classification = {
      ...classifyCommand(command),
      suggestedCapabilities: ["frontend-development"],
    };
    const plan = heuristicPlan({
      command,
      classification,
      agents: [frontend, reviewer, qa],
      policy,
    });
    expect(plan.subtasks.filter((s) => s.kind === "code_change")).toHaveLength(1);
    expect(plan.subtasks.some((s) => s.kind === "review")).toBe(false);
    expect(plan.subtasks.filter((s) => s.kind === "qa")).toHaveLength(1);
  });

  it("qaMode=never drops QA from a UI task and from LLM-emitted qa nodes", () => {
    const never = { ...policy, qaMode: "never" as const };
    const command = "fix the dashboard button";
    const plan = heuristicPlan({
      command,
      classification: classifyCommand(command),
      agents: [frontend, reviewer, qa],
      policy: never,
    });
    expect(plan.subtasks.some((s) => s.kind === "qa")).toBe(false);
    const hinted = applyPlanningHints(
      {
        version: 1,
        goal: "x",
        strategy: "dag",
        requiresApproval: true,
        maxConcurrency: 1,
        subtasks: [
          { key: "implement", title: "I", description: "x", kind: "code_change", capability: "frontend-development", dependencies: [], order: 0 },
          { key: "qa", title: "QA", description: "x", kind: "qa", capability: "browser-testing", dependencies: ["implement"], order: 1 },
        ],
      },
      [frontend, reviewer, qa],
      { command, classification: classifyCommand(command), policy: never }
    );
    expect(hinted.subtasks.map((s) => s.kind)).toEqual(["code_change"]);
  });

  it("applyPlanningHints adds nothing to a non-risky backend LLM plan in auto mode (and keeps the plan's own qa node)", () => {
    const hinted = applyPlanningHints(
      {
        version: 1,
        goal: "create flow.txt",
        strategy: "single",
        requiresApproval: true,
        maxConcurrency: 2,
        subtasks: [
          {
            key: "implement",
            title: "Implement",
            description: "create flow.txt",
            kind: "code_change",
            capability: "backend-development",
            dependencies: [],
            order: 0,
          },
          {
            key: "qa",
            title: "QA",
            description: "check it",
            kind: "qa",
            capability: "browser-testing",
            dependencies: ["implement"],
            order: 1,
          },
        ],
      },
      [backend, reviewer, qa],
      {
        command: "create flow.txt",
        classification: classifyCommand("create flow.txt"),
        policy,
      }
    );
    // The plan's own QA node is warranted (qaWarrant: "the plan already holds
    // a QA node" — the LLM planner read the request); auto adds no review to
    // a non-risky backend plan and no second QA node.
    expect(hinted.subtasks.map((s) => s.kind)).toEqual(["code_change", "qa"]);
    expect(hinted.subtasks.some((s) => s.kind === "review")).toBe(false);
  });

  it("an LLM-planned QA node survives auto mode even for backend work; request words alone never add one", () => {
    const base: Parameters<typeof applyPlanningHints>[0] = {
      version: 1,
      goal: "g",
      strategy: "single",
      requiresApproval: true,
      maxConcurrency: 1,
      subtasks: [
        { key: "implement", title: "I", description: "x", kind: "code_change", capability: "backend-development", dependencies: [], order: 0 },
      ],
    };
    const qaNode = { key: "qa", title: "QA", description: "check it", kind: "qa" as const, capability: "browser-testing", dependencies: ["implement"], order: 1 };
    const e2e = applyPlanningHints({ ...base, subtasks: [...base.subtasks, qaNode] }, [backend, reviewer, qa], {
      command: "fix the api and run an e2e check in the browser",
      classification: classifyCommand("fix the api and run an e2e check in the browser"),
      policy,
    });
    expect(e2e.subtasks.some((s) => s.kind === "qa")).toBe(true);
    // qaWarrant reads the plan, never the request's words: the same browser
    // request over a plan with no QA node adds nothing.
    const wordsOnly = applyPlanningHints(base, [backend, reviewer, qa], {
      command: "fix the api and run an e2e check in the browser",
      classification: classifyCommand("fix the api and run an e2e check in the browser"),
      policy,
    });
    expect(wordsOnly.subtasks.some((s) => s.kind === "qa")).toBe(false);
    const unit = applyPlanningHints(base, [backend, reviewer, qa], {
      command: "add unit tests to the parser",
      classification: classifyCommand("add unit tests to the parser"),
      policy,
    });
    expect(unit.subtasks.some((s) => s.kind === "qa")).toBe(false);
  });
});

describe("phase6 progressive planning: scenario B (complex auth)", () => {
  it("risk signal fires: review + QA present with dependencies respected", () => {
    const command = "add oauth login with token refresh";
    // The UI capability is the LLM classifier's decision; browser QA is
    // warranted because the change touches UI (qaWarrant).
    const classification = {
      ...classifyCommand(command),
      suggestedCapabilities: ["frontend-development"],
    };
    const plan = heuristicPlan({
      command,
      classification,
      agents: [frontend, reviewer, qa],
      policy,
    });
    const kinds = plan.subtasks.map((s) => s.kind);
    expect(kinds).toContain("code_change");
    expect(kinds).toContain("review");
    expect(kinds).toContain("qa");
    // ≥2 capabilities
    const capabilities = new Set(plan.subtasks.map((s) => s.capability));
    expect(capabilities.size).toBeGreaterThanOrEqual(2);
    // QA depends on review, review depends on the implementation
    const review = plan.subtasks.find((s) => s.kind === "review")!;
    const qaNode = plan.subtasks.find((s) => s.kind === "qa")!;
    expect(review.dependencies).toContain(plan.subtasks[0].key);
    expect(qaNode.dependencies).toContain(review.key);
    // no cycle: every dependency appears earlier in `order`
    for (const subtask of plan.subtasks) {
      for (const dep of subtask.dependencies) {
        const depNode = plan.subtasks.find((s) => s.key === dep);
        expect(depNode).toBeDefined();
        expect(depNode!.order).toBeLessThan(subtask.order);
      }
    }
  });

  it("multi-domain plan gets review on the risk signal and keeps parallel lanes", () => {
    const command = "add a settings page in the frontend and a settings api in the backend";
    // Plan 019: `multi` and its owners are the LLM classifier's decision
    // over the agent registry; the text layer reads only the change kind.
    const classification = {
      ...classifyCommand(command),
      kind: "multi" as const,
      strategy: "dag" as const,
      reasons: ["the request spans frontend and backend work"],
      suggestedCapabilities: ["frontend-development", "backend-development"],
    };
    const plan = heuristicPlan({
      command,
      classification,
      agents: [frontend, backend, reviewer, qa],
      policy,
    });
    const implementFront = plan.subtasks.find((s) => s.key === "implement_frontend");
    const implementBack = plan.subtasks.find((s) => s.key === "implement_backend");
    expect(implementFront?.dependencies).toEqual([]);
    expect(implementBack?.dependencies).toEqual([]);
    const review = plan.subtasks.find((s) => s.kind === "review");
    expect(review?.dependencies).toEqual(["implement_frontend", "implement_backend"]);
  });
});

describe("phase6 progressive planning: unroutable hint drop", () => {
  it("applyPlanningHints never adds a node no agent can serve", () => {
    // No reviewer and no QA agent: even an auth change gets no review/QA
    // hint nodes (they would be unroutable).
    const hinted = applyPlanningHints(
      {
        version: 1,
        goal: "add oauth login",
        strategy: "single",
        requiresApproval: true,
        maxConcurrency: 2,
        subtasks: [
          {
            key: "implement",
            title: "Implement",
            description: "add oauth login",
            kind: "code_change",
            capability: "frontend-development",
            dependencies: [],
            order: 0,
          },
        ],
      },
      [frontend],
      {
        command: "add oauth login",
        classification: classifyCommand("add oauth login"),
        policy,
      }
    );
    expect(hinted.subtasks).toHaveLength(1);
    expect(hinted.subtasks[0].kind).toBe("code_change");
  });
});
