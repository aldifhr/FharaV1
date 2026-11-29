import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  SPECIALIST_ROLES,
  ctoRolePrompt,
  leadRolePrompt,
  outputFormatPrompt,
  qaRolePrompt,
  specialistRolePrompt,
  systemPrompt,
  taskPrompt,
} from "@/prompts/architecture/compose";
import { ARCHITECTURE_PROMPTS } from "@/prompts/architecture/data";
import {
  ctoClassificationSchema,
  leadPlanSchema,
  qaReportSchema,
  specialistReportSchema,
} from "@/prompts/architecture/outputSchemas";
import { parseArchitectureJson, parseArchitectureOutput } from "@/prompts/architecture/validateOutput";

describe("fixed-workflow prompt set", () => {
  it("the bundled data matches the markdown sources (run npm run prompts:architecture)", () => {
    const dir = resolve(__dirname, "../src/prompts/architecture");
    const files = [
      ...readdirSync(dir)
        .filter((name) => name.endsWith(".md"))
        .sort(),
      ...readdirSync(join(dir, "roles"))
        .filter((name) => name.endsWith(".md"))
        .sort()
        .map((name) => `roles/${name}`),
    ];
    expect(Object.keys(ARCHITECTURE_PROMPTS).sort()).toEqual(files);
    for (const file of files) {
      const source = readFileSync(join(dir, file), "utf8").split("\r\n").join("\n").trim();
      expect(ARCHITECTURE_PROMPTS[file]).toBe(source);
    }
  });

  it("reads every prompt from the bundle, never from a file at run time", () => {
    const compose = readFileSync(resolve(__dirname, "../src/prompts/architecture/compose.ts"), "utf8");
    expect(compose).not.toContain("node:fs");
    expect(compose).toContain("ARCHITECTURE_PROMPTS");
  });

  it("every composed prompt is grounded in the architecture files", () => {
    expect(systemPrompt()).toContain("WORKFLOW COMPLIANCE");
    expect(ctoRolePrompt()).toContain("REQUEST CLASSIFICATION");
    // Plan 033: Lead owns project context and never plans; the CTO does.
    expect(leadRolePrompt()).toContain("never produce a task plan");
    expect(leadRolePrompt()).toContain("single planning authority");
    expect(qaRolePrompt()).toContain("TEST EVIDENCE");
    expect(outputFormatPrompt()).toContain("Specialist Completion Report");
  });

  it("specialist prompts substitute every role config without placeholders", () => {
    for (const role of SPECIALIST_ROLES) {
      const prompt = specialistRolePrompt(role);
      expect(prompt).not.toContain("{{");
      expect(prompt).toContain(`You are ${
        { frontend: "Frontend", backend: "Backend", designer: "Designer", devops: "DevOps", growth: "Growth" }[role]
      },`);
    }
  });

  it("task templates resolve every field", () => {
    const prompt = taskPrompt({
      taskId: "task-001",
      title: "Implement backend API",
      role: "Backend",
      objective: "Add an endpoint",
      description: "Implement it",
      scope: "apps/api/functions",
      projectContext: "DemoApp",
      dependencies: "none",
      expectedOutput: "endpoint",
      acceptanceCriteria: "returns 200",
      constraints: "no new deps",
    });
    expect(prompt).not.toContain("{{");
    expect(prompt).toContain("task-001");
    expect(prompt).toContain("returns 200");
  });
});

describe("output schemas", () => {
  it("accepts the documented shapes", () => {
    expect(
      ctoClassificationSchema.safeParse({
        request_type: "project_work",
        objective: "add search",
        reasoning_summary: "feature work",
        requires_lead: true,
      }).success
    ).toBe(true);

    expect(
      leadPlanSchema.safeParse({
        status: "ready",
        objective: "add search",
        technical_analysis: "backend then frontend",
        tasks: [
          {
            task_id: "task-001",
            title: "API",
            assigned_role: "backend",
            objective: "endpoint",
            description: "implement",
            scope: [],
            expected_output: [],
            dependencies: [],
            acceptance_criteria: [],
            testing_requirements: [],
          },
        ],
        qa_plan: { required: true, testing_scope: [], acceptance_criteria: [] },
        risks: [],
        assumptions: [],
      }).success
    ).toBe(true);

    expect(
      specialistReportSchema.safeParse({
        task_id: "task-001",
        status: "completed",
        summary: "done",
        files_changed: [],
        implementation_details: [],
        tests: [{ name: "unit", status: "passed", evidence: "12/12" }],
        blockers: [],
        notes: [],
      }).success
    ).toBe(true);

    expect(
      qaReportSchema.safeParse({
        status: "pass",
        summary: "verified",
        test_results: [{ scenario: "search", expected: "200", actual: "200", status: "passed", evidence: "curl" }],
        defects: [],
        untested_criteria: [],
        recommendation: "ship",
      }).success
    ).toBe(true);
  });

  it("rejects invented roles, statuses and missing fields", () => {
    expect(
      ctoClassificationSchema.safeParse({ request_type: "unknown", objective: "x", reasoning_summary: "y", requires_lead: true }).success
    ).toBe(false);
    expect(
      leadPlanSchema.safeParse({ status: "ready", objective: "x", technical_analysis: "y", tasks: [{ assigned_role: "cto" }], qa_plan: {}, risks: [], assumptions: [] }).success
    ).toBe(false);
    expect(
      specialistReportSchema.safeParse({ task_id: "t", status: "done", summary: "", files_changed: [], implementation_details: [], tests: [], blockers: [], notes: [] }).success
    ).toBe(false);
    expect(
      qaReportSchema.safeParse({ status: "pass", summary: "", test_results: [], defects: [{ severity: "unknown" }], untested_criteria: [], recommendation: "" }).success
    ).toBe(false);
  });
});

describe("architecture output parser", () => {
  const valid = {
    request_type: "conversation",
    objective: "answer a question",
    reasoning_summary: "no project work",
    requires_lead: false,
  };

  it("accepts JSON surrounded by prose and returns the typed value", () => {
    const result = parseArchitectureJson("ctoClassification", `Sure:\n${JSON.stringify(valid)}\nDone.`);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.request_type).toBe("conversation");
  });

  it("fails closed on a missing object and on a wrong shape", () => {
    expect(parseArchitectureJson("ctoClassification", "no json here").ok).toBe(false);
    const bad = parseArchitectureOutput("ctoClassification", { ...valid, requires_lead: "yes" });
    expect(bad.ok).toBe(false);
  });
});
