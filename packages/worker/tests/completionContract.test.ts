/**
 * GOAT G1: every code-writing prompt (code_change, native provider) carries
 * the shared completion contract, and the
 * Frontend and Backend roles get the fhara-discipline skill.
 */
import { describe, expect, test } from "vitest";
import { COMPLETION_CONTRACT, COMPLETION_CONTRACT_LINES, buildNativePrompt, codeChangePrompt } from "@/prompts";
import { AGENT_SEED_PROMPTS } from "@/api/functions/lib/prompts/agents";
import { builtinSkillKeysForRole } from "@/api/functions/lib/builtinSkills";

const CODE_ROLES = ["frontend", "backend"] as const;

describe("completion contract", () => {
  test("stays compact", () => {
    expect(COMPLETION_CONTRACT_LINES.length).toBeLessThanOrEqual(4);
    expect(COMPLETION_CONTRACT.length).toBeLessThan(700);
    expect(COMPLETION_CONTRACT).toMatch(/NOT RUN:/);
  });

  test.each(CODE_ROLES)("the %s code_change and native prompts contain it", (role) => {
    const subtask = { title: `${role} part`, description: "Add a field" };
    const cc = codeChangePrompt({ command: "Add a field", subtask, context: "ctx", staged: "", mcpFindings: "" });
    expect(cc).toContain(COMPLETION_CONTRACT);
    const native = buildNativePrompt({ ...subtask, command: "Add a field", systemPrompt: AGENT_SEED_PROMPTS[role] });
    expect(native).toContain(COMPLETION_CONTRACT);
    expect(native).toContain(AGENT_SEED_PROMPTS[role]);
    expect(builtinSkillKeysForRole(role)).toContain("fhara-discipline");
  });

  test("implement prompts do not wrap a scaffold in a project-named folder", () => {
    const subtask = { title: "Scaffold DemoApp with Vite and React", description: "Create a runnable Vite React app in DemoApp." };
    const rule = "The workspace root IS the project";
    const cc = codeChangePrompt({ command: "create vite react apps for DemoApp", subtask, context: "ctx", staged: "", mcpFindings: "" });
    expect(cc).toContain(rule);
    const native = buildNativePrompt({ ...subtask, command: "create vite react apps for DemoApp", systemPrompt: AGENT_SEED_PROMPTS.frontend });
    expect(native).toContain(rule);
  });

});
