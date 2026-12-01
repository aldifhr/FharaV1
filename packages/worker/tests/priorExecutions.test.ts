/**
 * Plan 060: the CTO's stored architecture decision must reach the implementer
 * after a re-queue. Without this the backend agent escalates "the decision is
 * not in context" forever, even though the subtask row is completed.
 */
import { describe, expect, test } from "vitest";
import { createSharedTaskContext, priorExecutionsFromSubtasks } from "@/orchestrator/taskContext";
import { buildAgentExecutionContext, formatAgentContextForPrompt } from "@/execution/agentContext";
import type { AgentDefinition } from "@/types";

const AGENT: AgentDefinition = {
  _id: "a1",
  name: "Backend",
  role: "backend",
  capabilities: ["backend-development"],
  systemPrompt: "backend",
};

const CLASSIFICATION = {
  kind: "code_change",
  strategy: "single",
  reasons: ["test"],
  suggestedCapabilities: ["backend-development"],
} as any;

describe("seed prior executions from stored subtasks (plan 060)", () => {
  test("a completed arch-decision row becomes a visible previous result", () => {
    const rows = priorExecutionsFromSubtasks([
      {
        key: "arch-decision",
        title: "Architecture decision: backend approach",
        capability: "architecture",
        assignedAgentName: "CTO",
        status: "completed",
        output: "Decision: go. Use a local JSON file; no authentication is required for this temporary store.",
        attempts: 1,
      },
      {
        key: "implement-backend",
        title: "Implement backend",
        capability: "backend-development",
        status: "blocked",
        output: "",
      },
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0].subtaskKey).toBe("arch-decision");
    expect(rows[0].summary).toContain("no authentication is required");

    const shared = createSharedTaskContext({
      taskId: "t1",
      projectId: "p1",
      originalRequest: "tambah backend, simpan hasil pake json aja sementara",
      title: "backend",
      classification: CLASSIFICATION,
      priorExecutions: rows,
    });
    const prompt = formatAgentContextForPrompt(
      buildAgentExecutionContext({ taskContext: shared, agent: AGENT, assignment: "Implement backend" })
    );
    expect(prompt).toContain("Previous results");
    expect(prompt).toContain("no authentication is required");
  });

  test("escalated and failed rows are never promoted to decisions", () => {
    const rows = priorExecutionsFromSubtasks([
      { key: "implement", status: "blocked", output: "" },
      { key: "failed", status: "failed", output: "Escalated (security): need auth" },
    ]);
    expect(rows).toEqual([]);
  });
});
