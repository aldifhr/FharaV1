import { describe, expect, it } from "vitest";
import { expectedOutputFor } from "@/execution/agentContext";

describe("expectedOutputFor", () => {
  it("keeps the review contract for a review subtask", () => {
    const output = expectedOutputFor("review", ["documentation-support"]);
    expect(output).toContain("Review verdict JSON");
  });

  it("keeps the test-report contract for a qa subtask", () => {
    const output = expectedOutputFor("qa", ["code-review"]);
    expect(output).toContain("Test report with verdict");
  });

  it("a code-review agent on an analysis subtask gets no verdict JSON", () => {
    const output = expectedOutputFor("analysis", [
      "backend-development",
      "code-review",
      "security-audit",
      "documentation-support",
    ]);
    expect(output).not.toContain("verdict");
    expect(output).toContain("plain summary");
  });

  it("read-only and execution kinds use the plain contract", () => {
    for (const kind of ["research", "audit", "code_change", "shell"]) {
      expect(expectedOutputFor(kind, ["code-review"])).toContain("plain summary");
    }
  });

  it("keeps the capability-based contract when no kind is supplied", () => {
    expect(expectedOutputFor(undefined, ["code-review"])).toContain("Review verdict JSON");
    expect(expectedOutputFor(undefined, ["browser-testing"])).toContain("Test report with verdict");
    expect(expectedOutputFor(undefined, ["general"])).toContain("plain summary");
  });
});
