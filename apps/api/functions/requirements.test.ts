import { describe, expect, test } from "vitest";
import { computeRequirementCoverage, type CoverageSubtask, type Requirement } from "./lib/requirements";

const requirement: Requirement = { id: "r1", text: "Install Vite and React.", source: "llm" };

const shell = (status: string, extra: Partial<CoverageSubtask> = {}): CoverageSubtask =>
  ({
    key: "install-packages",
    title: "Install Vite and React",
    description: "Run npm install vite react",
    kind: "shell",
    status,
    acceptanceStatus: null,
    requirementIds: ["r1"],
    ...extra,
  }) as CoverageSubtask;

const check = (subtasks: CoverageSubtask[]) =>
  computeRequirementCoverage({ requirements: [requirement], subtasks });

describe("plan 053: shell command evidence", () => {
  test("a completed shell command covers its requirement", () => {
    const report = check([shell("completed")]);
    expect(report.complete).toBe(true);
    expect(report.covered).toEqual(["r1"]);
    expect(report.requirements[0].subtasks[0].evidence).toEqual([
      expect.objectContaining({ kind: "command", status: "pass" }),
    ]);
  });

  test("a failed or skipped command is still missing evidence", () => {
    expect(check([shell("failed")]).missingEvidence).toEqual(["r1"]);
    expect(check([shell("skipped")]).missingEvidence).toEqual(["r1"]);
  });

  test("a failing gate on another subtask still blocks the requirement", () => {
    const failing: CoverageSubtask = {
      key: "verify",
      title: "Verify install",
      kind: "code_change",
      status: "completed",
      acceptanceStatus: "rejected",
      requirementIds: ["r1"],
      gateResults: [{ gateId: "tests", status: "fail", evidence: { kind: "gate", ref: "tests", summary: "tests failed" } }],
    } as CoverageSubtask;
    const report = check([shell("completed"), failing]);
    expect(report.complete).toBe(false);
    expect(report.missingEvidence).toEqual(["r1"]);
  });
});
