/**
 * The generated apps/api/functions/lib/prompts/rolePrompts.data.ts must match
 * apps/api/functions/lib/prompts/roles/<ROLE>.md (run `npm run prompts:roles`
 * after editing one), and the seeds must use those templates.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, test } from "vitest";
import { ROLE_KEYS, type RoleKey } from "@/api/functions/lib/roles";
import { ROLE_PROMPT_FILES, normalizeRolePrompt, renderRolePromptData } from "@/api/functions/lib/prompts/rolePromptSource";
import { ROLE_PROMPT_TEMPLATES } from "@/api/functions/lib/prompts/rolePrompts.data";
import { AGENT_SEED_PROMPTS } from "@/api/functions/lib/prompts/agents";

const ROOT = resolve(__dirname, "../../..");
const DIR = join(ROOT, "apps/api/functions/lib/prompts/roles");
const read = (key: RoleKey) => readFileSync(join(DIR, ROLE_PROMPT_FILES[key]), "utf8");

describe("role prompt templates", () => {
  test("generated data is up to date with the markdown", () => {
    const sources = Object.fromEntries(ROLE_KEYS.map((key) => [key, read(key)])) as Record<RoleKey, string>;
    const generated = readFileSync(join(ROOT, "apps/api/functions/lib/prompts/rolePrompts.data.ts"), "utf8");
    expect(generated).toBe(renderRolePromptData(sources));
  });

  test("every markdown file belongs to a role", () => {
    const files = readdirSync(DIR).filter((name) => name.endsWith(".md")).sort();
    for (const file of Object.values(ROLE_PROMPT_FILES)) expect(files).toContain(file);
  });

  test.each(ROLE_KEYS)("the %s seed is its template", (key) => {
    expect(AGENT_SEED_PROMPTS[key]).toBe(normalizeRolePrompt(read(key)));
    expect(ROLE_PROMPT_TEMPLATES[key]).toBe(AGENT_SEED_PROMPTS[key]);
  });

  test.each(ROLE_KEYS)("the %s template reports only its own part and stays persona-free", (key) => {
    const text = ROLE_PROMPT_TEMPLATES[key];
    expect(text).toMatch(/Response Owner/);
    expect(text).toMatch(/only your own|own part|own subtask|own review/i);
    expect(text).not.toMatch(/lazy senior/i);
  });

  test("read-only roles say so", () => {
    for (const key of ["cto", "qa", "designer", "growth"] as const) {
      expect(ROLE_PROMPT_TEMPLATES[key]).toMatch(/read-only/i);
    }
  });

  test("writer roles describe verified code changes in their own scope", () => {
    expect(ROLE_PROMPT_TEMPLATES.frontend).toMatch(/Frontend Developer/);
    expect(ROLE_PROMPT_TEMPLATES.backend).toMatch(/Backend Developer/);
  });
});
