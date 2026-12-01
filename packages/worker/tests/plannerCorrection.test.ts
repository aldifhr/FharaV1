import { beforeEach, describe, expect, it, vi } from "vitest";

const plannerMocks = vi.hoisted(() => ({
  responses: [] as string[],
  prompts: [] as string[][],
  handles: [] as unknown[][],
  call: vi.fn(),
}));

vi.mock("@/effects/llmCall", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/effects/llmCall")>();
  return {
    ...actual,
    runLlmCallWithFallback: async (_handles: unknown[], messages: Array<{ content: string }>) => {
      plannerMocks.prompts.push(messages.map((message) => message.content));
      plannerMocks.handles.push(_handles);
      plannerMocks.call();
      const content = plannerMocks.responses.shift();
      if (content === undefined) throw new Error("No planner response configured");
      return {
        result: { content, inputTokens: 1, outputTokens: 1 },
        servedBy: { config: { model: "test-model" } },
      };
    },
    usageMetaFor: () => ({}),
  };
});

import { BudgetExhaustedError } from "@/utils/budgetError";
import { classifyCommand } from "@/orchestrator/classifier";
import { createPlan } from "@/orchestrator/planner";
import { loadPolicy } from "@/orchestrator/policy";
import type { AgentDefinition } from "@/orchestrator/types";
import type { GlobalLLMConfig } from "@/llm";

const agents: AgentDefinition[] = [
  { _id: "cto", name: "CTO", role: "cto", capabilities: ["architecture"] },
  { _id: "frontend", name: "Frontend", role: "frontend", capabilities: ["frontend-development"] },
];
const llmConfig: GlobalLLMConfig = {
  provider: "openai-compatible",
  model: "test-model",
  baseUrl: "http://127.0.0.1:9",
  apiKey: "test-key",
};
const emptyPlan = JSON.stringify({ goal: "Redesign navbar", subtasks: [] });
const validPlan = JSON.stringify({
  goal: "Redesign navbar",
  strategy: "single",
  requiresApproval: true,
  maxConcurrency: 1,
  subtasks: [{
    key: "navbar",
    title: "Redesign navbar",
    description: "Update the navbar layout and styling.",
    kind: "code_change",
    capability: "frontend-development",
    dependencies: [],
    order: 0,
  }],
});

function plannerInput(overrides: {
  assertBudgetForCall?: () => void;
  onTokenUsage?: () => Promise<void>;
} = {}) {
  const command = "redesign navbar";
  return {
    command,
    classification: classifyCommand(command),
    agents,
    policy: loadPolicy(),
    llmConfig,
    ...overrides,
  };
}

describe("planner correction attempt", () => {
  beforeEach(() => {
    plannerMocks.responses = [];
    plannerMocks.prompts = [];
    plannerMocks.handles = [];
    plannerMocks.call.mockClear();
  });

  it("corrects an empty subtask list once with the same planner call chain", async () => {
    plannerMocks.responses.push(emptyPlan, validPlan);
    let budgetChecks = 0;
    let usageCalls = 0;

    const result = await createPlan(plannerInput({
      assertBudgetForCall: () => { budgetChecks += 1; },
      onTokenUsage: async () => { usageCalls += 1; },
    }));

    expect(result.createdBy).toBe("orchestrator");
    expect(result.plan.subtasks).toHaveLength(1);
    expect(plannerMocks.call).toHaveBeenCalledTimes(2);
    expect(plannerMocks.prompts[1]).toHaveLength(3);
    expect(plannerMocks.prompts[1][1]).toBe(emptyPlan);
    expect(plannerMocks.prompts[1][2]).toContain("at least one actionable subtask");
    expect(plannerMocks.handles[1]).toBe(plannerMocks.handles[0]);
    expect(budgetChecks).toBe(2);
    expect(usageCalls).toBe(2);
  });

  it("fails explicitly when the single correction is still invalid", async () => {
    plannerMocks.responses.push(emptyPlan, emptyPlan);

    await expect(createPlan(plannerInput())).rejects.toThrow(
      "Planner output failed validation after one correction attempt"
    );
    expect(plannerMocks.call).toHaveBeenCalledTimes(2);
  });

  it("does not make the correction call when the budget gate refuses it", async () => {
    plannerMocks.responses.push(emptyPlan);
    let budgetChecks = 0;

    await expect(createPlan(plannerInput({
      assertBudgetForCall: () => {
        budgetChecks += 1;
        if (budgetChecks === 2) throw new BudgetExhaustedError("call limit reached");
      },
    }))).rejects.toBeInstanceOf(BudgetExhaustedError);

    expect(budgetChecks).toBe(2);
    expect(plannerMocks.call).toHaveBeenCalledTimes(1);
  });
});
