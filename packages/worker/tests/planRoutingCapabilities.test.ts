import { describe, expect, it } from "vitest";
import { ensureRoutable, normalizePlannerCapabilities } from "@/orchestrator/planRouting";
import type { AgentDefinition, ExecutionPlan } from "@/types";

const agent = (over: Partial<AgentDefinition>): AgentDefinition =>
  ({
    _id: "a",
    name: "Frontend",
    role: "frontend",
    status: "idle",
    isEnabled: true,
    capabilities: ["frontend-development"],
    supportedTools: ["read_file", "write_file", "run_command"],
    priority: 8,
    ...over,
  }) as AgentDefinition;

const plan = (capability: string, kind: "shell" | "code_change" | "analysis" = "shell"): ExecutionPlan =>
  ({
    version: 1,
    goal: "install vite react",
    strategy: "single",
    requiresApproval: false,
    maxConcurrency: 1,
    subtasks: [
      {
        key: "install",
        title: "Install Vite and React",
        description: "Run exactly: npm install vite react",
        kind,
        capability,
        dependencies: [],
        order: 0,
      },
    ],
  }) as ExecutionPlan;

describe("plan 048: planner capability normalization", () => {
  it("relabels an undeclared shell capability to the classifier's offered capability", () => {
    const agents = [agent({})];
    const notes: string[] = [];
    const normalized = normalizePlannerCapabilities(plan("shell-execution"), agents, "frontend-development", notes);
    expect(normalized.subtasks[0].capability).toBe("frontend-development");
    expect(normalized.subtasks[0].kind).toBe("shell");
    expect(notes.join(" ")).toContain("shell-execution");
    expect(ensureRoutable(normalized, agents)).not.toBeNull();
  });

  it("leaves a capability that an enabled agent declares alone", () => {
    const agents = [agent({ capabilities: ["shell-execution"], supportedTools: ["read_file", "run_command"] })];
    const notes: string[] = [];
    const normalized = normalizePlannerCapabilities(plan("shell-execution"), agents, "frontend-development", notes);
    expect(normalized.subtasks[0].capability).toBe("shell-execution");
    expect(notes).toEqual([]);
  });

  it("does not guess when no offered fallback exists", () => {
    const agents = [agent({})];
    const notes: string[] = [];
    const normalized = normalizePlannerCapabilities(plan("shell-execution"), agents, undefined, notes);
    expect(normalized.subtasks[0].capability).toBe("shell-execution");
    expect(ensureRoutable(normalized, agents)).toBeNull();
  });

  it("normalizes code_change labels too but never reads non-execution nodes", () => {
    const agents = [agent({})];
    const notes: string[] = [];
    const changed = normalizePlannerCapabilities(plan("unknown", "code_change"), agents, "frontend-development", notes);
    expect(changed.subtasks[0].capability).toBe("frontend-development");
    const unchanged = normalizePlannerCapabilities(plan("unknown", "analysis"), agents, "frontend-development", []);
    expect(unchanged.subtasks[0].capability).toBe("unknown");
  });
});
