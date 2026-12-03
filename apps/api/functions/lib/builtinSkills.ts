/**
 * Built-in skills Fhara ships with (pure; no Convex APIs).
 *
 * The text lives in skills/builtin/<key>/SKILL.md and is bundled through
 * the generated builtinSkills.data.ts. This module adds what the files do
 * not say: which fixed-team roles get each skill by default, the order
 * they are attached in (the inline prompt budget drops the last skills
 * first), and where adapted text came from.
 *
 * Seeding (agents.ts `syncFixedTeam` → skills.ts `seedBuiltinSkills`):
 *  - a built-in is inserted into the Library once; deleting it is final
 *    (`builtinSkillSeeds` remembers it was seeded);
 *  - each enabled fixed-team agent of a default role gets it attached
 *    once; detaching it is final too (`agents.builtinSkillsApplied`).
 * User edits to a seeded skill are never overwritten.
 */
import { BUILTIN_SKILL_SOURCES } from "./builtinSkills.data";
import type { BuiltinSkillSource } from "./builtinSkillSource";
import type { RoleKey } from "./roles";

export type BuiltinSkillMeta = {
  key: string;
  /** Fixed-team roles that get the skill attached by default. */
  roles: readonly RoleKey[];
  /** Tags stored on the Library row. */
  tags: readonly string[];
  /** Upstream the text was adapted from; unset for Fhara-written skills. */
  upstream?: { repo: string; path: string; license: string; sha?: string };
};

/** Attach order matters: inline skills share one budget (lib/skills.ts). */
export const BUILTIN_SKILL_META: readonly BuiltinSkillMeta[] = [
  { key: "design-system-detection", roles: ["frontend"], tags: ["design", "frontend", "builtin"] },
  {
    key: "design-options-review",
    roles: ["qa"],
    tags: ["design", "review", "builtin"],
    upstream: { repo: "mikecann/threadbear", path: "AGENTS.md (show_options rules)", license: "MIT", sha: "b697f32" },
  },
  {
    key: "frontend-design",
    roles: ["frontend"],
    tags: ["design", "frontend", "builtin"],
    upstream: {
      repo: "anthropics/skills",
      path: "skills/frontend-design/SKILL.md",
      license: "Apache-2.0",
      sha: "2c5958ecac7cee2b583967a2c4981d0f4a75c579",
    },
  },
  {
    key: "ui-ux-rules",
    roles: ["frontend"],
    tags: ["design", "ux", "builtin"],
    upstream: {
      repo: "nextlevelbuilder/ui-ux-pro-max-skill",
      path: "src/ui-ux-pro-max (rules + data)",
      license: "MIT",
      sha: "6ae86f61f520d6ca229d2f40e070410638c908c5",
    },
  },
  {
    key: "design-taste-frontend",
    roles: ["frontend"],
    tags: ["design", "frontend", "builtin"],
    upstream: {
      repo: "leonxlnx/taste-skill",
      path: "skills/taste-skill/SKILL.md",
      license: "MIT",
      sha: "952435f63acece7d2fcb4b4d3c1786c1c43603e0",
    },
  },
  {
    // Motion is a design decision, and Designer's prompt has the room for it:
    // Frontend's inline budget is already full (see the budget test).
    key: "motion-design",
    roles: ["designer"],
    tags: ["design", "motion", "builtin"],
    upstream: {
      repo: "emilkowalski/skills",
      path: "skills/animate/SKILL.md",
      license: "MIT",
      sha: "f2a50de0",
    },
  },
  {
    key: "motion-review",
    roles: ["designer"],
    tags: ["design", "motion", "review", "builtin"],
    upstream: {
      repo: "emilkowalski/skills",
      path: "skills/review-animations/SKILL.md",
      license: "MIT",
      sha: "f2a50de0",
    },
  },
  {
    key: "impeccable",
    roles: ["qa"],
    tags: ["design", "ux", "review", "builtin"],
    upstream: {
      repo: "pbakaus/impeccable",
      path: ".agents/skills/impeccable/SKILL.md",
      license: "Apache-2.0",
      sha: "be9e2608003a9eb5248ce021c92789c014fd3360",
    },
  },
  {
    // Audit-shaped (report findings, WCAG criteria), so QA owns it; Frontend
    // builds against the accessibility rules inside ui-ux-rules instead.
    key: "accessibility-audit",
    roles: ["qa"],
    tags: ["a11y", "review", "builtin"],
    upstream: {
      repo: "khasky/awesome-agent-skills",
      path: "skills/awesome-accessibility-audit/SKILL.md",
      license: "MIT",
      sha: "58ea4e8915de64907d04cc909a1b8c6e5cf0fcb7",
    },
  },
  {
    // Also audit-shaped, and the live rules are fetched at run time.
    key: "web-interface-guidelines",
    roles: ["qa"],
    tags: ["design", "review", "builtin"],
    upstream: {
      repo: "vercel-labs/agent-skills",
      path: "skills/web-design-guidelines/SKILL.md",
      license: "MIT",
      sha: "1a2c79d4e6c4a2283dc2c614b6538cbe1ed5ca62",
    },
  },
  {
    // Last, so a code role's design skills keep their place in the budget.
    key: "fhara-discipline",
    roles: ["frontend", "backend"],
    tags: ["discipline", "verification", "builtin"],
    upstream: {
      repo: "goat-si/goat",
      path: "packages/provider-core/src/server/builtinSkills/goatDiscipline.ts",
      license: "MIT",
      sha: "718f5b11",
    },
  },
  {
    // After the discipline skill: the code roles' budget drops it first.
    key: "review-checklist",
    roles: ["frontend", "backend", "qa"],
    tags: ["review", "testing", "builtin"],
    upstream: {
      repo: "deepseek-ai/deepseek-harness",
      path: "docs/defensive-patterns/general.md, docs/testing.md, .agents/skills (code-review, error-handling, ci-test-reliability)",
      license: "MIT",
      sha: "e8f7b93",
    },
  },
];

export type BuiltinSkill = BuiltinSkillSource & BuiltinSkillMeta;

/** Built-ins in attach order, text joined with metadata. */
export const BUILTIN_SKILLS: readonly BuiltinSkill[] = BUILTIN_SKILL_META.map((meta) => {
  const source = BUILTIN_SKILL_SOURCES.find((s) => s.key === meta.key);
  if (!source) throw new Error(`Built-in skill "${meta.key}" has no skills/builtin/${meta.key}/SKILL.md`);
  return { ...source, ...meta };
});

/** Built-in keys a role gets by default, in attach order. */
export function builtinSkillKeysForRole(role: string | undefined): string[] {
  const key = (role ?? "").trim().toLowerCase();
  return BUILTIN_SKILLS.filter((s) => (s.roles as readonly string[]).includes(key)).map((s) => s.key);
}
