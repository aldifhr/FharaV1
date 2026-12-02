/**
 * Plan 040: enforced role permissions in the worker.
 *
 * The permission table lives in the shared role registry
 * (apps/api/functions/lib/roles.ts `ROLES[k].permissions`). This module maps a
 * stored agent (free-text role, declared tools) onto it, so the executor
 * refuses a write, a command or a web call the role may not make, whatever
 * the row's `supportedTools` or prompt say.
 *
 * A custom role (not one of the seven, no alias) keeps what its declared
 * tools allowed before plan 040 (`permissionsFromTools`).
 */
import {
  canWritePath,
  permissionsFromTools,
  ROLES,
  type RolePermissions,
} from "@/api/functions/lib/roles";

export type { RolePermissions, RoleKey } from "@/api/functions/lib/roles";
export { canWritePath, resolveRoleKey } from "@/api/functions/lib/roles";
import { resolveRoleKey } from "@/api/functions/lib/roles";

export function permissionsForAgent(agent: { role?: string; supportedTools?: readonly string[] }): RolePermissions {
  const key = resolveRoleKey(agent.role ?? "");
  return key ? ROLES[key].permissions : permissionsFromTools(agent.supportedTools);
}

/** The read-only Agent Reach web tool (`execution/webReachTools` names it the same). */
const WEB_REACH_TOOL = "web_reach";

/**
 * Whether this agent gets the web tool: its role's table grants web calls and
 * the agent declares `web_reach` in its own tools. One predicate for the whole
 * worker, so capability discovery and the executor cannot disagree about it —
 * a declared tool never widens what the role may do, and a role that grants
 * web calls never hands the tool to an agent that did not ask for it.
 */
export function mayUseWebReach(agent: { role?: string; supportedTools?: readonly string[] }): boolean {
  return permissionsForAgent(agent).web && (agent.supportedTools ?? []).includes(WEB_REACH_TOOL);
}

/** Whether the role may stage any file change at all. */
export function canWriteAny(permissions: RolePermissions): boolean {
  return permissions.write === true || (Array.isArray(permissions.write) && permissions.write.length > 0);
}

/**
 * Commands a `"verify"` shell role (QA) may run: tests, typecheck, build
 * and read-only git. Anything that changes the workspace (git pull/fetch)
 * is refused. Always checked after the exact-argv allowlist.
 */
const VERIFY_COMMANDS: ReadonlyArray<readonly string[]> = [
  ["npm", "run", "test"],
  ["npm", "run", "typecheck"],
  ["npm", "run", "build"],
  ["npx", "tsc", "--noEmit"],
  ["git", "status"],
  ["git", "diff"],
  ["git", "log"],
  ["git", "branch", "--show-current"],
  ["node", "--version"],
];

export function isVerifyCommand(command: string, args: readonly string[]): boolean {
  const argv = [command, ...args];
  return VERIFY_COMMANDS.some((prefix) => prefix.every((part, index) => argv[index] === part));
}

/** Null when the role may run this (already allowlisted) command, else why not. */
export function shellDenial(roleLabel: string, permissions: RolePermissions, command: string, args: readonly string[]): string | null {
  if (permissions.shell === "none") return `the ${roleLabel} role may not run commands`;
  if (permissions.shell === "verify" && !isVerifyCommand(command, args)) {
    return `the ${roleLabel} role may only run tests, typecheck, build and read-only git`;
  }
  return null;
}

/** Null when the role may write `filePath`, else why not. */
export function writeDenial(roleLabel: string, permissions: RolePermissions, filePath: string): string | null {
  if (canWritePath(permissions, filePath)) return null;
  if (permissions.write === false) return `the ${roleLabel} role is read-only`;
  return `the ${roleLabel} role may only write ${(permissions.write as readonly string[]).join(", ")}`;
}
