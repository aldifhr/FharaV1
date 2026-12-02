import { describe, expect, it } from "vitest";
import { routingHintPromptLines } from "@/prompts/routingHint";

// The planning prompt's hint block: a named order of roles must reach the
// planner as a sequencing instruction, so a two-role request runs one subtask
// at a time instead of in parallel.
describe("routingHintPromptLines: a named order of roles", () => {
  it("names the order and asks for one chained subtask per role", () => {
    const lines = routingHintPromptLines({ source: "mention", hard: true, orderedRoles: ["designer", "frontend"] });
    const text = lines.join("\n");
    expect(text).toContain("requested order: Designer → Frontend");
    expect(text).toContain("set maxConcurrency to 1");
  });

  it("says nothing about order for a single role", () => {
    const text = routingHintPromptLines({ source: "mention", role: "frontend" }).join("\n");
    expect(text).not.toContain("requested order");
    expect(text).not.toContain("maxConcurrency");
  });

  it("an absent hint has no block, and one with only an order still has one", () => {
    expect(routingHintPromptLines(null)).toEqual([]);
    expect(routingHintPromptLines(undefined)).toEqual([]);
    expect(routingHintPromptLines({ source: "mention", orderedRoles: ["qa", "backend"] }).join("\n")).toContain("requested order");
  });
});
