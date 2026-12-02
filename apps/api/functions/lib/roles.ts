/**
 * Single source of truth for the team roles.
 *
 * Pure TypeScript (no FharaRuntime, Node or DOM APIs) so it can be imported by the
 * FharaRuntime backend (fixed-team seed, role registry), the web app (role menus,
 * labels, @mention chip colours - via the `@/api/functions/lib/roles` alias)
 * and the worker.
 *
 * The fixed team is the user-approved roster: CTO, Lead, Frontend, Designer,
 * Backend, DevOps, QA, Growth.
 */

/** Current roles, in display order. Every role menu reads this list. */
export const ROLE_KEYS = [
  "cto",
  "lead",
  "frontend",
  "backend",
  "devops",
  "qa",
  "designer",
  "growth",
] as const;

export type RoleKey = (typeof ROLE_KEYS)[number];

/**
 * What a role may do, enforced by the worker executor (plan 040), not only
 * by its prompt.
 *
 * - `write`: `true` = stage file changes anywhere in its subtask scope;
 *   an array = only paths matching one of these globs (`*` within a path
 *   segment, a trailing `/**` for a whole directory); `false` = never.
 * - `shell`: `"allowlist"` = any command on the worker's exact-argv
 *   allowlist; `"verify"` = only the verification commands on it (tests,
 *   typecheck, build, read-only git); `"none"` = no commands.
 * - `web`: the read-only Agent Reach web tool (`web_reach`).
 * - `push`: always false. Push / PR stay user-approved runtime steps.
 * - `options`: the `show_options` tool (lib/optionsReview.ts): ask the
 *   user to pick between options (html mockups, images, markdown
 *   trade-offs). Read-only for the repository; the subtask waits for the
 *   answer. Off for the fixed-team roles; Designer turns it on for mockup
 *   choices. Turn it on per role here when its prompt and planner rules are ready.
 *
 * Destructive or push-like commands always ask for approval for every role
 * (lib/commandRules.ts); nothing here relaxes that.
 */
export interface RolePermissions {
  read: true;
  write: boolean | readonly string[];
  shell: "none" | "verify" | "allowlist";
  web: boolean;
  push: false;
  options: boolean;
}

/**
 * Canonical successor for legacy role aliases. Stored agents and chat
 * messages may still carry old role names; this maps them to the current
 * role so the rest of the system never needs to know about the old roles.
 */
export const LEGACY_ROLE_SUCCESSORS: Readonly<Record<string, RoleKey>> = {
  "ui-ux": "designer",
  ux: "designer",
  support: "backend",
  documentation: "backend",
  "technical-writer": "backend",
  writer: "backend",
  "dev ops": "devops",
  "devops engineer": "devops",
  reviewer: "qa",
  "code-review": "qa",
  "code review": "qa",
  researcher: "cto",
  research: "cto",
  "product-analyst": "cto",
  product: "cto",
  analyst: "cto",
  "product analyst": "cto",
  "project lead": "lead",
  "team lead": "lead",
  orchestrator: "cto",
  planner: "cto",
  architect: "cto",
};

export interface RoleDefinition {
  key: RoleKey;
  /** Short label shown in the UI and used as the seeded agent's name. */
  label: string;
  /** Long title stored on the role registry row (`roleDefinitions.name`). */
  title: string;
  category: string;
  /** Description seeded onto the fixed-team agent. */
  description: string;
  /** Description stored on the role registry row. */
  registryDescription: string;
  /**
   * Description the worker uses in planner/router prompts, when it differs
   * from `description` (falls back to `description`).
   */
  workerDescription?: string;
  /** Default capabilities seeded onto the fixed-team agent. */
  capabilities: readonly string[];
  /** Capabilities stored on the role registry row. */
  registryCapabilities: readonly string[];
  /** Default tools (agent `supportedTools` and registry `defaultTools`). */
  defaultTools: readonly string[];
  /** Enforced permissions (plan 040). `defaultTools` mirrors them. */
  permissions: RolePermissions;
  /** Fixed-team scheduling defaults. */
  priority: number;
  maxConcurrency: number;
  /** One-line responsibilities hint (mirrors the worker's systemPromptHint). */
  hint: string;
  /**
   * Stack-neutral area of expertise for conversation (personal chat). The
   * `hint` and seed prompt name this product's own stack (e.g. FharaRuntime) for
   * task execution; in chat the role talks about any stack the user uses.
   */
  chatSummary: string;
  /** Key into `AGENT_SEED_PROMPTS` (lib/prompts/agents.ts). */
  defaultPromptKey: RoleKey;
  /** @mention chip classes (full strings so Tailwind picks them up). */
  color: string;
}

export const ROLES: Record<RoleKey, RoleDefinition> = {
  cto: {
    key: "cto",
    label: "CTO",
    title: "CTO",
    category: "Leadership",
    description: "Technical architecture, technical decisions, risk evaluation.",
    registryDescription: "Technical architecture, technical decisions, risk evaluation.",
    workerDescription: "Technical architecture decisions, only when the planner flags one (new dependency, schema, auth boundary, API contract, infra split).",
    // code-review is the CTO's own review of a finished task's implementation
    // diff (the plan's review node). security-audit and project-coordination
    // are not CTO capabilities: security-audit lives in Backend,
    // project-coordination is system code.
    capabilities: ["architecture", "research", "code-review"],
    registryCapabilities: ["architecture", "research", "code-review"],
    defaultTools: ["read_file"],
    permissions: { read: true, write: false, shell: "none", web: false, push: false, options: false },
    priority: 9,
    maxConcurrency: 2,
    hint: "Decide technical approach, architecture, and risk with brief rationale. Read-only planning and review - no code writing, no over-engineering. Two reply modes: for a decision report, use 2-3 plain-language sentences with no bullets, headers, or terminal output; for an analysis, explanation, audit or review, there is no sentence limit and structure is allowed - read the manifests/config, entry points, and every file in the directory being analysed before answering, cite only file:line values copied from numbered tool output and quote the source line, grep the whole repository before calling any file orphaned, and cover structure and data flow, dependencies and versions from the manifests, connected vs orphan files, visible risks or bugs, and next steps.",
    chatSummary: "Technical direction, architecture, technology choices, data modelling and risk trade-offs.",
    defaultPromptKey: "cto",
    color: "bg-blue-500/10 text-blue-700 ring-blue-500/20 dark:bg-blue-500/20 dark:text-blue-300",
  },

  lead: {
    key: "lead",
    label: "Lead",
    title: "Project Lead",
    category: "Leadership",
    description: "Clarifies project outcomes, priorities, acceptance criteria, milestones, and stakeholder context.",
    registryDescription: "Project outcomes, priorities, acceptance criteria, milestones, and stakeholder context.",
    workerDescription: "Read-only project context and requirements clarification; never plans or dispatches execution.",
    capabilities: ["project-context"],
    registryCapabilities: ["project-context"],
    defaultTools: ["read_file"],
    permissions: { read: true, write: false, shell: "none", web: false, push: false, options: false },
    priority: 8,
    maxConcurrency: 2,
    hint: "Clarify business goals, project context, priorities and acceptance criteria. Read-only: do not edit files, run commands, plan DAGs, dispatch agents, schedule work, or make technical architecture decisions.",
    chatSummary: "Project goals, stakeholder context, priorities, milestones and acceptance criteria.",
    defaultPromptKey: "lead",
    color: "bg-violet-500/10 text-violet-700 ring-violet-500/20 dark:bg-violet-500/20 dark:text-violet-300",
  },

  frontend: {
    key: "frontend",
    label: "Frontend",
    title: "Frontend Developer",
    category: "Engineering",
    description: "Frontend implementation, React, responsive UI, design fidelity.",
    registryDescription: "Frontend implementation, React, responsive UI.",
    workerDescription: "React development. UI implementation.",
    capabilities: ["frontend-development", "ui-ux-design"],
    registryCapabilities: ["frontend-development", "ui-ux-design"],
    defaultTools: ["read_file", "write_file", "run_command"],
    permissions: { read: true, write: true, shell: "allowlist", web: false, push: false, options: false },
    priority: 8,
    maxConcurrency: 2,
    hint: "Implement exactly the assigned frontend subtask, reusing UI primitives; strict TypeScript, accessible markup, English copy. Report changed files and limits. Never mark the global task complete.",
    chatSummary: "Frontend development: UI frameworks, components, state, styling, responsive layout and accessibility.",
    defaultPromptKey: "frontend",
    color: "bg-emerald-500/10 text-emerald-700 ring-emerald-500/20 dark:bg-emerald-500/20 dark:text-emerald-300",
  },
  backend: {
    key: "backend",
    label: "Backend",
    title: "Backend Developer",
    category: "Engineering",
    description: "Backend, API, database implementation, server-side business logic.",
    registryDescription: "Backend, API, database, server-side logic.",
    workerDescription: "API development and server-side business logic.",
    capabilities: ["backend-development", "code-review", "security-audit", "documentation-support"],
    registryCapabilities: ["backend-development", "code-review", "security-audit", "documentation-support"],
    defaultTools: ["read_file", "write_file", "run_command"],
    permissions: { read: true, write: true, shell: "allowlist", web: false, push: false, options: false },
    priority: 8,
    maxConcurrency: 2,
    hint: "Implement exactly the assigned backend subtask (FharaRuntime functions, schema, validation), keeping security invariants and additive schema changes. Report changed files and limits. Never mark the global task complete.",
    chatSummary: "Backend development: APIs, business logic, databases, auth, data validation and integrations.",
    defaultPromptKey: "backend",
    color: "bg-amber-500/10 text-amber-800 ring-amber-500/20 dark:bg-amber-500/20 dark:text-amber-300",
  },
  devops: {
    key: "devops",
    label: "DevOps",
    title: "DevOps Engineer",
    category: "Engineering",
    description: "CI, build tooling, container, and infrastructure changes.",
    registryDescription: "CI, build tooling, container, and infrastructure changes.",
    workerDescription: "CI and deployment configuration in the explicitly scoped infrastructure paths.",
    capabilities: ["devops"],
    registryCapabilities: ["devops"],
    defaultTools: ["read_file", "write_file", "run_command"],
    permissions: { read: true, write: [".github/**", "Dockerfile*", "docker-compose*", "infra/**"], shell: "allowlist", web: false, push: false, options: false },
    priority: 7,
    maxConcurrency: 2,
    hint: "Implement only assigned CI, container, and infrastructure changes within .github/**, Dockerfile*, docker-compose*, and infra/**. Use allowlisted commands; never change application code or push.",
    chatSummary: "DevOps: CI/CD workflows, build tooling, containers, deployment configuration and infrastructure.",
    defaultPromptKey: "devops",
    color: "bg-sky-500/10 text-sky-700 ring-sky-500/20 dark:bg-sky-500/20 dark:text-sky-300",
  },
  qa: {
    key: "qa",
    label: "QA",
    title: "QA Engineer",
    category: "Quality",
    description: "Testing, bug detection, quality assurance, verification.",
    registryDescription: "Testing, bug detection, quality assurance, verification.",
    workerDescription: "Test planning, execution, bug detection, quality verification.",
    capabilities: ["browser-testing", "code-review"],
    registryCapabilities: ["browser-testing", "code-review"],
    defaultTools: ["read_file", "run_command"],
    permissions: { read: true, write: false, shell: "verify", web: false, push: false, options: false },
    priority: 7,
    maxConcurrency: 2,
    hint: "Verify with the narrowest relevant checks and report evidence. Distinguish executed tests from proposed ones - never fabricate results. Defects go back to the implementer with a concrete repro.",
    chatSummary: "Testing and quality: test strategy, unit/integration/end-to-end tests, bug hunting and verification.",
    defaultPromptKey: "qa",
    color: "bg-orange-500/10 text-orange-700 ring-orange-500/20 dark:bg-orange-500/20 dark:text-orange-300",
  },

  designer: {
    key: "designer",
    label: "Designer",
    title: "UI/UX Designer",
    category: "Design",
    description: "UI/UX design specifications, layout, interaction states, accessibility, visual mockups.",
    registryDescription: "UI/UX design specifications, layout, interaction states, accessibility.",
    workerDescription: "Design specifications and visual mockups; hands implementation to Frontend. Read-only.",
    capabilities: ["ui-ux-design"],
    registryCapabilities: ["ui-ux-design"],
    defaultTools: ["read_file"],
    permissions: { read: true, write: false, shell: "none", web: false, push: false, options: true },
    priority: 6,
    maxConcurrency: 2,
    hint: "Produce implementation-ready design specs: layout, component hierarchy, tokens, states, responsive and accessibility notes. When more than one direction is plausible, mock 2-4 static HTML variants and ask the user to pick with show_options. Never edit project files or run commands; hand implementation to Frontend. Report only your own subtask.",
    chatSummary: "UI/UX design: layout, information hierarchy, interaction patterns, design systems, accessibility and visual mockups.",
    defaultPromptKey: "designer",
    color: "bg-fuchsia-500/10 text-fuchsia-700 ring-fuchsia-500/20 dark:bg-fuchsia-500/20 dark:text-fuchsia-300",
  },

  growth: {
    key: "growth",
    label: "Growth",
    title: "Growth Specialist",
    category: "Growth",
    description: "Product growth strategy, acquisition, activation, retention, analytics and experiment design.",
    registryDescription: "Product growth strategy, acquisition, activation, retention, analytics and experimentation.",
    workerDescription: "Growth strategy and measurable experiment design; read-only analysis, hands implementation to Frontend.",
    capabilities: ["growth-marketing"],
    registryCapabilities: ["growth-marketing"],
    // Growth is the one fixed role that reads the public web: its claims about
    // the market, competitors and positioning are grounded in what it can read,
    // not in what it remembers. Read-only like the rest (write and shell off).
    defaultTools: ["read_file", "web_reach"],
    permissions: { read: true, write: false, shell: "none", web: true, push: false, options: false },
    priority: 6,
    maxConcurrency: 2,
    hint: "Analyze growth opportunities in the existing product and define measurable experiments with a hypothesis, metric and guardrail. Ground claims in what the repo or the user's data actually shows; never invent numbers. Read-only: do not edit files, run commands or push. Hand implementation to Frontend and analytics instrumentation to Backend. Report only your own subtask.",
    chatSummary: "Product growth: acquisition, activation, retention, referral, monetisation, funnel analytics and experimentation.",
    defaultPromptKey: "growth",
    color: "bg-lime-500/10 text-lime-700 ring-lime-500/20 dark:bg-lime-500/20 dark:text-lime-300",
  },

};

/**
 * Order the fixed-team sync seeds agents in (and appends them to a
 * project's `agentIds`).
 */
export const FIXED_TEAM_SEED_ORDER: readonly RoleKey[] = ["cto", "lead", "frontend", "designer", "backend", "devops", "qa", "growth"];

/** The fixed team as the sidebar and Team list show it, top to bottom. */
export const FIXED_TEAM_DISPLAY_ORDER: readonly RoleKey[] = ["cto", "lead", "frontend", "designer", "backend", "devops", "qa", "growth"];

/** "product-analyst" ? "Product Analyst": the label for a key with no role row. */
function titleCaseRoleKey(key: string): string {
  return key
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

/**
 * Capabilities a fixed role used to ship with and must no longer carry.
 * The sync otherwise only ever UNIONS defaults into existing rows, so a
 * revoked default must be named here or it never leaves the row.
 * `code-review` is deliberately NOT revoked: the CTO owns the review node for
 * a finished task, so a row that still carries it keeps it and a fresh row
 * gains it from the seed. Only these are removed; capabilities a user added
 * by hand are kept.
 */
export const REVOKED_DEFAULT_CAPABILITIES: Readonly<Record<string, readonly string[]>> = {
  cto: ["security-audit", "project-coordination"],
};

/** Permissions for a fixed role key (null for an unknown/custom role). */
export function rolePermissionsFor(role: string | undefined): RolePermissions | null {
  const key = resolveRoleKey(role ?? "");
  return key ? ROLES[key].permissions : null;
}

/**
 * Permissions for a custom role (not one of the four): derived from the
 * row's declared tools, which is what such an agent could do before
 * plan 040. Never grants push.
 */
export function permissionsFromTools(supportedTools: readonly string[] | undefined): RolePermissions {
  const tools = new Set(supportedTools ?? []);
  return {
    read: true,
    write: tools.has("write_file"),
    shell: tools.has("run_command") ? "allowlist" : "none",
    web: tools.has("web_reach"),
    push: false,
    options: tools.has("show_options"),
  };
}

function globToRegExp(glob: string): RegExp {
  let out = "";
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i];
    if (ch === "*" && glob[i + 1] === "*") {
      // "**/" matches zero or more directories; a trailing "**" anything.
      if (glob[i + 2] === "/") {
        out += "(?:.*/)?";
        i += 2;
      } else {
        out += ".*";
        i += 1;
      }
    } else if (ch === "*") {
      out += "[^/]*";
    } else if (ch === "?") {
      out += "[^/]";
    } else {
      out += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${out}$`);
}

/**
 * Whether `permissions` let the role write `filePath` (repo-relative).
 *
 * The malformed-path check runs before the role's own grant: `write: true`
 * means "anywhere in the worktree", not "anywhere". A path that climbs above
 * the workspace root is refused for every role, writer included.
 */
export function canWritePath(permissions: RolePermissions, filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, "/").replace(/^\.\//, "");
  if (!normalized || normalized.split("/").includes("..")) return false;
  if (permissions.write === true) return true;
  if (permissions.write === false) return false;
  return permissions.write.some((glob) => globToRegExp(glob).test(normalized));
}

/**
 * Whether an agent of this role writes code in tasks (Frontend or Backend;
 * a custom role with write_file). Chat write requests addressed to such an
 * agent are offered as a task routed to it.
 */
export function isCodeWritingRole(role: string | undefined, supportedTools?: readonly string[]): boolean {
  const perms = rolePermissionsFor(role) ?? (supportedTools ? permissionsFromTools(supportedTools) : null);
  return Boolean(perms && perms.write !== false);
}

/** "Product Analyst", "product_analyst", "UI/UX" ? "product-analyst", "ui-ux". */
export function normalizeRoleKey(role: string | undefined): string {
  return (role ?? "").trim().toLowerCase().replace(/[\s_\/]+/g, "-");
}

export function isRoleKey(value: string): value is RoleKey {
  return (ROLE_KEYS as readonly string[]).includes(value);
}

/** Role key for a mention like "@QA" / "@frontend", or null if unknown. */
export function roleKeyForMention(mention: string): RoleKey | null {
  const raw = (mention.startsWith("@") ? mention.slice(1) : mention).trim().toLowerCase();
  if (!raw) return null;
  return resolveRoleKey(raw);
}

/**
 * The one free-text role resolver (keys, titles and retired aliases). Stored
 * agents, handoff output and LLM routing all use it; the worker re-exports it
 * from `utils/rolePolicy` so there is no second implementation.
 */
const ROLE_ALIASES: Readonly<Record<string, RoleKey>> = {
  ...LEGACY_ROLE_SUCCESSORS,
  "ui/ux": "designer",
  "ui/ux designer": "designer",
  "dev ops engineer": "devops",
  "dev-ops engineer": "devops",
  "frontend-developer": "frontend",
  developer: "frontend",
  "backend-developer": "backend",
  tester: "qa",
  security: "backend",
  "security auditor": "backend",
  "security engineer": "backend",
  database: "backend",
  "database engineer": "backend",
  db: "backend",
};

const ROLE_BY_NAME: ReadonlyMap<string, RoleKey> = new Map<string, RoleKey>([
  ...ROLE_KEYS.flatMap((key): Array<[string, RoleKey]> => [
    [key, key],
    [ROLES[key].title.toLowerCase(), key],
  ]),
  ...Object.entries(ROLE_ALIASES),
]);

/** Free-text role (key, title or alias) → live RoleKey, or null when unknown. */
export function resolveRoleKey(role: string): RoleKey | null {
  const raw = (role ?? "").trim().toLowerCase();
  if (!raw) return null;
  return ROLE_BY_NAME.get(raw) ?? ROLE_BY_NAME.get(raw.replace(/[\s_\/]+/g, "-")) ?? null;
}

/** Whether a stored role is the CTO (including its orchestrator aliases). */
export function isCtoRole(role: string): boolean {
  const key = resolveRoleKey(role);
  const raw = normalizeRoleKey(role);
  return key === "cto" && ["cto", "architect", "orchestrator", "planner", "manager"].includes(raw);
}

/** Stack-neutral chat area for a role (null for an unknown/custom role). */
export function roleChatSummary(role: string | undefined): string | null {
  const key = resolveRoleKey(role ?? "");
  return key ? ROLES[key].chatSummary : null;
}

/** Role label for a role key, e.g. "frontend" -> "Frontend". */
export function roleLabel(role: string | null | undefined): string {
  const raw = (role ?? "").trim().toLowerCase();
  if (!raw) return "Agent";
  const key: string = LEGACY_ROLE_SUCCESSORS[raw] ?? raw;
  if (isRoleKey(key)) return ROLES[key].label;
  return titleCaseRoleKey(key);
}
