import type { AgentDefinition } from "@/types";
import { canWriteAny, permissionsForAgent } from "@/utils/rolePolicy";
import { isAgentAvailable, routeCapability } from "./capabilities";
// Pure path-scope helpers live in `@/utils/ownershipPaths` (shared with the
// execution layer and the scheduler); re-exported for existing importers.
export {
  MAX_ALLOWED_PATHS,
  MAX_ALLOWED_PATH_LENGTH,
  normalizeAllowedPaths,
  isPathWithinOwnership,
  pathsOverlap,
  type NormalizeOwnershipResult,
} from "@/utils/ownershipPaths";

function hasGlobChar(segment: string): boolean {
  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i];
    if (ch === "*" || ch === "?" || ch === "[" || ch === "{") return true;
  }
  return false;
}

function normalizePathPrefix(raw: string): string {
  const segments = raw.trim().replaceAll("\\", "/").split("/");
  if (segments[0] === ".") segments.shift();
  // Keep only the literal directory part of a glob: "src/components/**/*.tsx"
  // scopes to "src/components".
  const literal: string[] = [];
  for (const segment of segments) {
    if (hasGlobChar(segment)) break;
    literal.push(segment);
  }
  let joined = literal.join("/");
  while (joined.endsWith("/")) joined = joined.slice(0, -1);
  return joined;
}

/**
 * True when a (possibly absolute, worktree-rooted) file sits inside scope.
 * A single-segment scope such as `lib` is rooted at the worktree: it must not
 * match every nested `lib` directory in a monorepo.
 */
function fileInScope(file: string, scope: string): boolean {
  if (file === scope || file.startsWith(`${scope}/`)) return true;
  if (!scope.includes("/")) return false;
  return file.endsWith(`/${scope}`) || file.includes(`/${scope}/`);
}

export interface FixCandidate {
  key: string;
  kind: string;
  capability: string;
  allowedPaths?: string[];
}

/**
 * A scope that names the whole source tree instead of a directory in it.
 * `src` covers everything a single-app plan plans, so it says nothing about
 * WHICH node wrote a file — the executor still accepts it as a write scope
 * (`isPathWithinOwnership`), which is why it cannot simply be dropped here.
 */
const GENERIC_SCOPES: ReadonlySet<string> = new Set(["src"]);

/**
 * Pick the fix owner for review findings: the code_change subtask whose
 * allowedPaths is the LONGEST prefix of a finding file.
 *
 * A generic `src` scope is a LAST RESORT, never a preference: it is used only
 * when no narrower scope matches, and only when exactly one code_change node
 * claims it — two nodes scoped `src` say nothing about which one wrote the
 * file. No finding path, no matching scope, or an ambiguous generic scope
 * means no owner: the caller stops with that reason instead of silently
 * selecting the most recent code_change.
 */
/** A finding's repo-relative path with "/" separators and no leading "./". */
function normalizeFindingPath(filePath: string | undefined): string {
  const trimmed = (filePath ?? "").trim().replaceAll("\\", "/");
  return trimmed.startsWith("./") ? trimmed.slice(2) : trimmed;
}

export function pickFixOwner(
  candidates: FixCandidate[],
  findings: Array<{ filePath?: string }>
): FixCandidate | undefined {
  const codeChanges = candidates.filter((s) => s.kind === "code_change");
  if (codeChanges.length === 0) return undefined;
  const files = findings
    .map((f) => normalizeFindingPath(f.filePath))
    .filter(Boolean)
    .map((f) => f.toLowerCase());
  if (files.length === 0) return undefined;

  let best: FixCandidate | undefined;
  let bestLen = -1;
  const genericOwners = new Set<string>();
  let genericOwner: FixCandidate | undefined;
  for (const candidate of codeChanges) {
    for (const scopeRaw of candidate.allowedPaths ?? []) {
      const scope = normalizePathPrefix(scopeRaw).toLowerCase();
      if (!scope) continue;
      if (!files.some((file) => fileInScope(file, scope))) continue;
      if (GENERIC_SCOPES.has(scope)) {
        genericOwners.add(candidate.key);
        genericOwner = candidate;
        continue;
      }
      if (scope.length > bestLen) {
        bestLen = scope.length;
        best = candidate;
      }
    }
  }
  if (best) return best;
  return genericOwners.size === 1 ? genericOwner : undefined;
}

/**
 * The owner for a loop that prefers some implementers (QA prefers the UI
 * ones). A finding whose file a scope claims picks that node. A finding that
 * names no file — a structural QA failure ("Page body is empty") — goes to the
 * one preferred implementer, or, when there are several, to the one whose
 * scope claims a file the run changed. A finding that NAMES a file nothing
 * claims stays unowned: naming a path is a statement, not a hint to ignore.
 */
export function pickPreferredFixOwner(
  candidates: FixCandidate[],
  findings: Array<{ filePath?: string }>,
  prefer: (candidate: FixCandidate) => boolean,
  claimPaths: readonly string[] = []
): FixCandidate | undefined {
  const preferred = candidates.filter((candidate) => candidate.kind === "code_change" && prefer(candidate));
  const pool = preferred.length > 0 ? preferred : candidates;
  const byPath = pickFixOwner(pool, findings);
  if (byPath) return byPath;
  // A finding that named a file nothing claims stays unowned: naming a path
  // is a statement, and pointing it at another node is a guess.
  if (!findings.every((finding) => !(finding.filePath ?? "").trim())) return undefined;
  if (preferred.length === 1) return preferred[0];
  // Several implementers and a failure that names nothing: fall back to the
  // files the run changed, the same rule the verification loop applies.
  const changed = claimPaths.find((file) => file.trim());
  return changed ? pickFixOwner(pool, [{ filePath: changed }]) : undefined;
}

export interface FixOwner {
  /** The code_change subtask that owns the findings' files. */
  subtask: FixCandidate;
  /** The agent that wrote that subtask's code (else its capability owner). */
  agent: AgentDefinition;
}

/**
 * Plan 040: the ONE rule for who gets a fix (review, QA, verification and
 * orchestrator critical findings): the code_change subtask that owns the
 * findings' files (`pickFixOwner`, or the caller's narrower candidate
 * list), and the agent that actually wrote it (`writerByKey`, the run's
 * assignment) — else the agent its capability routes to. Never the first
 * Frontend/Backend in the roster, never a catch-all ("general"),
 * never a role that may not write. Null = nobody owns it: the caller stops
 * with a reason instead of guessing.
 *
 * With `prefer` (QA), a finding no scope claims goes to the one preferred
 * implementer: a plan with a single UI implementer has exactly one possible
 * owner, and leaving it unowned is what failed a whole task on a structural
 * QA check that named no file.
 */
export function ownerForFix(input: {
  subtasks: FixCandidate[];
  findings: Array<{ filePath?: string }>;
  agents: AgentDefinition[];
  writerByKey?: ReadonlyMap<string, AgentDefinition>;
  /** Restrict owners first (e.g. QA prefers UI implementers); falls back to all. */
  prefer?: (candidate: FixCandidate) => boolean;
  /** Files the run changed, used when a finding names no file at all. */
  claimPaths?: readonly string[];
}): FixOwner | null {
  const subtask = input.prefer
    ? pickPreferredFixOwner(input.subtasks, input.findings, input.prefer, input.claimPaths)
    : pickFixOwner(input.subtasks, input.findings);
  if (!subtask) return null;
  const writer = input.writerByKey?.get(subtask.key);
  const enabled = input.agents.filter(isAgentAvailable);
  const agent =
    writer && enabled.some((candidate) => candidate._id === writer._id)
      ? writer
      : routeCapability(subtask.capability, enabled);
  if (!agent || !canWriteAny(permissionsForAgent(agent))) return null;
  return { subtask, agent };
}
