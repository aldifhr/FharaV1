import { describe, expect, it } from "vitest";
import { validatePlan, validateStoredPlan, findCycle } from "@/orchestrator/planValidator";

const validPlan = {
  goal: "Ship a feature",
  strategy: "dag",
  subtasks: [
    {
      key: "implement",
      title: "Implement",
      description: "Do the work",
      kind: "code_change",
      capability: "frontend-development",
      dependencies: [],
      order: 0,
    },
    {
      key: "review",
      title: "Review",
      description: "Check the work",
      kind: "review",
      capability: "code-review",
      dependencies: ["implement"],
      order: 1,
    },
  ],
};

describe("plan validator", () => {
  it("accepts a valid plan and forces the approval gate for code changes", () => {
    const result = validatePlan({ ...validPlan, requiresApproval: false }, 8);
    expect(result.ok).toBe(true);
    expect(result.plan?.requiresApproval).toBe(true);
    expect(result.plan?.subtasks.map((subtask) => subtask.key)).toEqual([
      "implement",
      "review",
    ]);
  });

  it("retains only bounded QA assertions linked to a QA subtask requirement", () => {
    const result = validatePlan({
      ...validPlan,
      requirements: [{ id: "r1", text: "Add three instructional steps", source: "fallback" }],
      subtasks: [
        { ...validPlan.subtasks[0], requirementIds: ["r1"] },
        {
          key: "qa",
          title: "Verify steps",
          description: "Check the requested steps appear",
          kind: "qa",
          capability: "browser-testing",
          dependencies: ["implement"],
          order: 1,
          requirementIds: ["r1"],
          qaAssertions: [{ requirementId: "r1", visibleText: "Step 1: Choose a plan" }],
        },
      ],
    }, 8);
    expect(result.ok).toBe(true);
    expect(result.plan?.subtasks[1].qaAssertions).toEqual([
      { requirementId: "r1", visibleText: "Step 1: Choose a plan" },
    ]);
  });

  it("keeps bounded clarification questions with recommended options", () => {
    const result = validatePlan({
      ...validPlan,
      needsClarification: [
        { question: "Which footer layout?", options: ["(Recommended) Three columns", "Two columns", "  ", "Two columns"] },
        { question: "" },
        { question: "Fourth question" },
      ],
    }, 8);
    expect(result.ok).toBe(true);
    expect(result.plan?.needsClarification).toEqual([
      { question: "Which footer layout?", options: ["(Recommended) Three columns", "Two columns"] },
      { question: "Fourth question" },
    ]);
  });

  it("accepts selector and package assertions but drops malformed ones", () => {
    const qa = {
      key: "qa",
      title: "Verify requirements",
      description: "Verify the requested behavior",
      kind: "qa",
      capability: "browser-testing",
      dependencies: ["implement"],
      order: 1,
      requirementIds: ["r1", "r2"],
      qaAssertions: [
        { requirementId: "r1", selector: 'svg[aria-hidden="true"]', minCount: 3 },
        { requirementId: "r2", packageName: "@heroicons/react" },
        { requirementId: "r2", visibleText: "Heroicons installed", selector: "svg" },
        { requirementId: "unknown", selector: "svg" },
      ],
    };
    const result = validatePlan({
      ...validPlan,
      requirements: [
        { id: "r1", text: "Add three decorative icons", source: "fallback" },
        { id: "r2", text: "Install a package", source: "fallback" },
      ],
      subtasks: [{ ...validPlan.subtasks[0], requirementIds: ["r1", "r2"] }, qa],
    }, 8);
    expect(result.ok).toBe(true);
    expect(result.plan?.subtasks[1].qaAssertions).toEqual([
      { requirementId: "r1", selector: 'svg[aria-hidden="true"]', minCount: 3 },
      { requirementId: "r2", packageName: "@heroicons/react" },
    ]);
  });

  it("rejects duplicate keys", () => {
    const result = validatePlan(
      {
        ...validPlan,
        subtasks: [
          { ...validPlan.subtasks[0] },
          { ...validPlan.subtasks[1], key: "implement", dependencies: [] },
        ],
      },
      8
    );
    expect(result.ok).toBe(false);
    expect(result.errors.join(" ")).toContain("duplicate");
  });

  it("rejects unknown dependencies", () => {
    const result = validatePlan(
      {
        ...validPlan,
        subtasks: [{ ...validPlan.subtasks[0], dependencies: ["missing"] }],
      },
      8
    );
    expect(result.ok).toBe(false);
    expect(result.errors.join(" ")).toContain("unknown subtask");
  });

  it("detects dependency cycles", () => {
    const result = validatePlan(
      {
        ...validPlan,
        subtasks: [
          { ...validPlan.subtasks[0], dependencies: ["review"] },
          { ...validPlan.subtasks[1], dependencies: ["implement"] },
        ],
      },
      8
    );
    expect(result.ok).toBe(false);
    expect(result.errors.join(" ")).toContain("cycle");
    expect(
      findCycle([
        { key: "a", title: "", description: "", kind: "analysis", capability: "general", dependencies: ["b"], order: 0 },
        { key: "b", title: "", description: "", kind: "analysis", capability: "general", dependencies: ["a"], order: 1 },
      ])
    ).not.toBeNull();
  });

  it("enforces the subtask budget", () => {
    const result = validatePlan(validPlan, 1);
    expect(result.ok).toBe(false);
    expect(result.errors.join(" ")).toContain("limit is 1");
  });

  it("drops source gates for a conversation task but keeps them for research", () => {
    const raw = {
      goal: "Record the selected option",
      strategy: "single",
      subtasks: [
        {
          key: "record-selection",
          title: "Record selected option",
          description: "Confirm the user's choice",
          kind: "analysis",
          capability: "project-context",
          dependencies: [],
          order: 0,
          acceptance: [
            { id: "selection-source", criterion: "Confirm and cite its source", check: "review", target: "output:sources" },
            { id: "deliverable", criterion: "The answer is non-empty", check: "review", target: "output" },
          ],
        },
      ],
    };
    const conversation = validatePlan(raw, 8, { taskKind: "conversation" });
    expect(conversation.ok).toBe(true);
    expect(conversation.plan?.subtasks[0].acceptance?.map((gate) => gate.id)).toEqual(["deliverable"]);

    const research = validatePlan(raw, 8, { taskKind: "research" });
    expect(research.plan?.subtasks[0].acceptance?.map((gate) => gate.id)).toEqual([
      "selection-source",
      "deliverable",
    ]);
  });

  it("converts a write node to an ungated analysis node for a conversation task", () => {
    const result = validatePlan(
      {
        ...validPlan,
        subtasks: [{ ...validPlan.subtasks[0], allowedPaths: ["src/status.tsx"] }],
      },
      8,
      { taskKind: "conversation" }
    );
    expect(result.ok).toBe(true);
    expect(result.plan?.subtasks[0].kind).toBe("analysis");
    expect(result.plan?.subtasks[0].allowedPaths).toBeUndefined();
    expect(result.plan?.requiresApproval).toBe(false);
  });

  it("rejects invalid keys", () => {
    const result = validatePlan(
      { ...validPlan, subtasks: [{ ...validPlan.subtasks[0], key: "Bad Key!" }] },
      8
    );
    expect(result.ok).toBe(false);
  });

  it("keeps declared path ownership and rejects escaping entries", () => {
    const subtasks = [
      { ...validPlan.subtasks[0], allowedPaths: ["apps/web"] },
      validPlan.subtasks[1],
    ];
    const ok = validatePlan({ ...validPlan, subtasks }, 8);
    expect(ok.ok).toBe(true);
    expect(ok.plan?.subtasks[0].allowedPaths).toEqual(["apps/web"]);

    const bad = validatePlan(
      {
        ...validPlan,
        subtasks: [{ ...validPlan.subtasks[0], allowedPaths: ["../secret"] }, validPlan.subtasks[1]],
      },
      8
    );
    expect(bad.ok).toBe(false);
    expect(bad.errors.join(" ")).toContain("allowedPaths");
  });
});

describe("stored plan validation", () => {
  const big = {
    ...validPlan,
    subtasks: Array.from({ length: 9 }, (_, i) => ({
      key: `n${i}`,
      title: `Node ${i}`,
      description: "work",
      kind: "code_change",
      capability: "frontend-development",
      dependencies: i === 0 ? [] : [`n${i - 1}`],
      order: i,
    })),
  };

  it("accepts a stored plan that grew past the planner cap with runner-added nodes", () => {
    expect(validatePlan(big, 8).ok).toBe(false);
    expect(validateStoredPlan(big, 8).ok).toBe(true);
  });

  it("still rejects a structurally invalid stored plan", () => {
    const broken = { ...big, subtasks: [...big.subtasks, { ...big.subtasks[0], key: "x", dependencies: ["missing"] }] };
    expect(validateStoredPlan(broken, 8).ok).toBe(false);
  });
});
