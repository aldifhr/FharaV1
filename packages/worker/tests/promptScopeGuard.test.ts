/**
 * Plan 059: the CTO decision node and implement prompts must not invent
 * requirements the user never asked for. A fabricated auth requirement caused
 * a 30-round escalation loop on "save results to a temporary JSON file".
 */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { IMPLEMENTATION_RULES, codeChangePrompt } from "@/prompts/codeChange";
import { PLAN_NODE_INSTRUCTIONS, planningPromptParts } from "@/prompts/planner";

describe("prompt scope guard", () => {
  test("the architecture decision derives constraints from the request, not invented auth", () => {
    const instruction = PLAN_NODE_INSTRUCTIONS.archDecision;
    expect(instruction).toContain("Base the constraints only on the user's request and the plan");
    expect(instruction).toContain("do not invent requirements the user did not ask for");
    expect(instruction).toContain("temporary local JSON store");
    expect(instruction).toContain('"Decision: revise"');
  });

  test("implement prompts carry no STOP/escalate rule (plan 063)", () => {
    const prompt = codeChangePrompt({
      command: "add a font",
      subtask: { title: "Add font", description: "Add MonoBrains", allowedPaths: [], objective: "", constraints: [], deliverable: "", acceptance: [] },
      context: "src/index.css",
      staged: "",
      qaMode: "auto",
      mcpFindings: "",
    });
    expect(prompt).not.toContain("STOP and escalate");
    expect(prompt).not.toContain('"escalation":{"kind"');
    expect(prompt).not.toContain("Only escalate a security-sensitive choice");
    // The plan-scope guard from plan 059 stays in the planner, not here.
    expect(PLAN_NODE_INSTRUCTIONS.archDecision).toContain("do not invent requirements the user did not ask for");
  });

  test("an explicitly named visual asset is implemented, not declined (plan 062)", () => {
    const joined = IMPLEMENTATION_RULES.join("\n");
    expect(joined).toContain("font, icon set or other visual asset the user names explicitly");
    expect(joined).toContain('do NOT return {"files":[]} or escalate only because no download URL or license text was found');
    // The plan 059 security rule lives in the planner, not the implementer (plan 063).
    expect(PLAN_NODE_INSTRUCTIONS.archDecision).toContain("do not invent requirements the user did not ask for");
  });

  test("the executor no longer produces escalation outcomes (plan 064)", () => {
    const executor = readFileSync(new URL("../src/execution/agentExecutor.ts", import.meta.url), "utf8");
    for (const producer of ["escalationFromAnswer", "detectEscalation", "escalateOutcome", "agent.escalation"]) {
      expect(executor).not.toContain(producer);
    }
    const decision = readFileSync(new URL("../src/services/runner/decision.ts", import.meta.url), "utf8");
    expect(decision).not.toContain("handleEscalation");
    // Plan 065: scope is a hint; the approval gate, not allowedPaths, decides writes.
    expect(executor).not.toContain("isPathWithinOwnership");
    const scopedPrompt = codeChangePrompt({
      command: "x",
      subtask: { title: "x", description: "x", allowedPaths: ["src"], objective: "", constraints: [], deliverable: "", acceptance: [] },
      context: "",
      staged: "",
      mcpFindings: "",
    });
    expect(scopedPrompt).not.toContain("Declared ownership");
    expect(scopedPrompt).not.toContain("Only modify files inside it");
  });

  test("the planner writes the plan in the user's language", () => {
    const parts = planningPromptParts({
      command: "tambahkan backend",
      classification: { kind: "code_change", strategy: "single", reasons: [], suggestedCapabilities: [] } as any,
      policy: { maxReplans: 2, maxSubtasks: 10 },
      capabilityList: "- backend: backend-development",
    });
    expect(parts.stable.join("\n")).toContain(
      "Write the goal, subtask titles and descriptions in English, regardless of the language of the user's request"
    );
  });
});
