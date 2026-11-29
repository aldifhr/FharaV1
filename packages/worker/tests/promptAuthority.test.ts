/**
 * Plan 033: one planning authority across both prompt layers.
 *
 * The personas the runtime ships (`apps/api/functions/lib/prompts/roles/*.md`,
 * generated into `rolePrompts.data.ts`) and the canonical prompt set in
 * `packages/worker/src/prompts/architecture/*.md` must never disagree about who
 * plans: the CTO does, the planner is its subroutine, the scheduler only
 * executes, and Lead answers project-context questions.
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, test } from "vitest";
import { ROLE_KEYS } from "@/api/functions/lib/roles";
import { ROLE_PROMPT_TEMPLATES } from "@/api/functions/lib/prompts/rolePrompts.data";

const ROOT = resolve(__dirname, "../../..");
const ARCHITECTURE = join(ROOT, "packages/worker/src/prompts/architecture");

const AUTHORITY = "The CTO is the single planning authority, the planner is its subroutine, and the scheduler only executes.";

/** Statements that name a planning step the worker does not have. */
const FORBIDDEN = [
  "through Lead",
  "technical-planning subroutine",
  "produce the structured technical plan",
  "Creates implementation plans",
];

const read = (name: string) => readFileSync(join(ARCHITECTURE, name), "utf8");

describe("planning authority", () => {
  test.each(ROLE_KEYS)("the %s persona states the one planning authority", (key) => {
    expect(ROLE_PROMPT_TEMPLATES[key]).toContain(AUTHORITY);
  });

  test.each(ROLE_KEYS)("the %s persona names no missing planning step", (key) => {
    for (const forbidden of FORBIDDEN) {
      expect(ROLE_PROMPT_TEMPLATES[key]).not.toContain(forbidden);
    }
  });

  test("the canonical set states the same authority", () => {
    for (const file of ["SYSTEM_PROMPT.md", "CTO_ROLE_PROMPT.md", "LEAD_ROLE_PROMPT.md"]) {
      const text = read(file);
      expect(text).toContain(AUTHORITY);
      for (const forbidden of FORBIDDEN) expect(text).not.toContain(forbidden);
    }
  });

  test("Lead never plans in either layer", () => {
    const lead = ROLE_PROMPT_TEMPLATES.lead;
    const canonical = read("LEAD_ROLE_PROMPT.md");
    for (const text of [lead, canonical]) {
      expect(text).not.toContain("Break the implementation into tasks");
      expect(text).not.toContain("Assigned specialist role");
      expect(text).not.toContain("task plan for the CTO");
    }
    // Lead is a chat role: it may not plan, dispatch or execute.
    expect(lead).toContain("Read-only");
  });
});
