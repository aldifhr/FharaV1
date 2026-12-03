/** Parse `opencode debug config` stdout (JSON, possibly after a banner). */
export function parseDebugConfig(stdout: string): Record<string, unknown> | null {
  const start = stdout.indexOf("{");
  if (start < 0) return null;
  try {
    const parsed = JSON.parse(stdout.slice(start));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
/** One agent entry of `opencode debug agents` (2.x: an array of agents, each with its flattened rules). */
export interface OpencodeDebugAgent {
  id: string;
  permissions: unknown;
}

/** Parse `opencode debug agents` stdout (a JSON array, possibly after a banner); null when unreadable. */
export function parseDebugAgents(stdout: string): OpencodeDebugAgent[] | null {
  const start = stdout.indexOf("[");
  if (start < 0) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout.slice(start));
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;
  const agents: OpencodeDebugAgent[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const r = item as Record<string, unknown>;
    if (typeof r.id !== "string") return null;
    agents.push({ id: r.id, permissions: r.permissions });
  }
  return agents;
}
/** One entry of `opencode debug skill` (1.19.5: a JSON array of {name, description, location, content}). */
export interface OpencodeDebugSkill {
  name: string;
  location: string;
}

/** OpenCode's own bundled skills report this location; they are hidden by `skill: "deny"`. */
export const OPENCODE_BUILTIN_SKILL_LOCATION = "<built-in>";

/** Parse `opencode debug skill` stdout (JSON array, possibly after a banner); null when unreadable. */
export function parseDebugSkills(stdout: string): OpencodeDebugSkill[] | null {
  const start = stdout.indexOf("[");
  if (start < 0) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout.slice(start));
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;
  const out: OpencodeDebugSkill[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== "object") return null;
    const r = item as Record<string, unknown>;
    out.push({ name: typeof r.name === "string" ? r.name : "?", location: typeof r.location === "string" ? r.location : "" });
  }
  return out;
}

/** Null when every listed skill is an OpenCode built-in, else the first outside skill (fail closed). */
export function externalSkillViolation(skills: readonly OpencodeDebugSkill[]): string | null {
  const outside = skills.filter((s) => s.location !== OPENCODE_BUILTIN_SKILL_LOCATION);
  if (outside.length === 0) return null;
  const first = outside[0]!;
  return `OpenCode can see ${outside.length} skill(s) Fhara did not assign, e.g. "${first.name}" at ${first.location || "an unknown location"}`;
}
const NATIVE_LIMIT_RE =
  /(rate\s*limit|too\s+many\s+requests|quota|credit|balance|limit\s+reached|usage\s+limit|capacity|overloaded|429|403\s+forbidden|insufficient)/i;

/** Classify a native CLI failure that is really a provider/model limit. */
export function nativeLimitReason(text: string | undefined): string | null {
  if (!text?.trim()) return null;
  const match = NATIVE_LIMIT_RE.exec(text);
  if (!match) return null;
  const line = text.split(/\r?\n/).find((entry) => NATIVE_LIMIT_RE.test(entry)) ?? match[0];
  return line.trim().slice(0, 300);
}
