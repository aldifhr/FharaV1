/**
 * L1: role × operation table for OpenCode runs.
 *
 * Table shape and `decideToolAccess` (default deny for an unknown role or
 * operation) are copied from opencode-agent-orchestration-kit
 * `opencode/scripts/runtime-permission-policy.mjs` (Apache-2.0; see
 * THIRD_PARTY_NOTICES.md). Modified by Fhara: the agent ids are Fhara's live
 * roles, the values mirror `ROLES[k].permissions`
 * (apps/api/functions/lib/roles.ts) with no "ask" (OpenCode runs unattended),
 * and `delegate` is a plain decision because Fhara never lets OpenCode
 * spawn sub-agents. Per-role limits were removed by owner decision: every
 * known live role may use every known operation; unknown roles and unknown
 * operations still fail closed via `decideToolAccess`.
 */
import type { RoleKey } from "@/api/functions/lib/roles";

export type PolicyDecision = "allow" | "deny";

export const POLICY_OPERATIONS = Object.freeze([
  "read",
  "write",
  "shell",
  "network",
  "commit",
  "push",
  "deploy",
  "delegate",
] as const);
export type PolicyOperation = (typeof POLICY_OPERATIONS)[number];

/** Every known operation allowed for a known live role. */
const ALLOW_ALL_OPERATIONS: Readonly<Record<PolicyOperation, PolicyDecision>> = Object.freeze({
  read: "allow",
  write: "allow",
  shell: "allow",
  network: "allow",
  commit: "allow",
  push: "allow",
  deploy: "allow",
  delegate: "allow",
});

export const ROLE_OPERATION_POLICY: Readonly<Record<RoleKey, Readonly<Record<PolicyOperation, PolicyDecision>>>> = Object.freeze({
  cto: ALLOW_ALL_OPERATIONS,
  lead: ALLOW_ALL_OPERATIONS,
  frontend: ALLOW_ALL_OPERATIONS,
  backend: ALLOW_ALL_OPERATIONS,
  devops: ALLOW_ALL_OPERATIONS,
  qa: ALLOW_ALL_OPERATIONS,
  designer: ALLOW_ALL_OPERATIONS,
  growth: ALLOW_ALL_OPERATIONS,
});

/** Default deny: an unknown role or operation is never allowed. */
export function decideToolAccess(input: { roleKey?: string | null; operation?: string }): PolicyDecision {
  const policy = input.roleKey ? (ROLE_OPERATION_POLICY as Record<string, Record<string, PolicyDecision>>)[input.roleKey] : undefined;
  if (!policy || !POLICY_OPERATIONS.includes(input.operation as PolicyOperation)) return "deny";
  return policy[input.operation as PolicyOperation] === "allow" ? "allow" : "deny";
}
