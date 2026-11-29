/** Pure workspace-relative ownership-scope helpers (no orchestrator state).
 * Shared by the worker (re-exported from packages/worker/src/utils/ownershipPaths)
 * and the backend plan validator (lib/planValidation.ts). */

export const MAX_ALLOWED_PATHS = 20;
export const MAX_ALLOWED_PATH_LENGTH = 200;

export type NormalizeOwnershipResult =
  | { ok: true; paths?: string[] }
  | { ok: false; error: string };

export function normalizeOwnershipEntry(entry: string): string | null {
  const normalized = entry.trim().replace(/\\/g, "/").replace(/^\.\//, "");
  if (!normalized || normalized === "." ) return null;
  if (normalized.startsWith("/") || /^[a-z]:\//i.test(normalized)) return null;
  if (normalized.split("/").some((segment) => segment === ".." || segment === "")) return null;
  return normalized;
}

export function normalizeAllowedPaths(raw: unknown): NormalizeOwnershipResult {
  if (raw === undefined || raw === null) return { ok: true };
  if (!Array.isArray(raw)) return { ok: false, error: "allowedPaths must be an array of paths" };
  if (raw.length > MAX_ALLOWED_PATHS) {
    return { ok: false, error: `allowedPaths has ${raw.length} entries; limit is ${MAX_ALLOWED_PATHS}` };
  }
  const paths: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== "string") {
      return { ok: false, error: "allowedPaths entries must be strings" };
    }
    if (entry.length > MAX_ALLOWED_PATH_LENGTH) {
      return { ok: false, error: `allowedPaths entry exceeds ${MAX_ALLOWED_PATH_LENGTH} characters` };
    }
    // A directory scope written with a trailing slash ("src/", as the
    // planner's workspace layout lists directories) is the same scope.
    const normalized = normalizeOwnershipEntry(entry.trim().replace(/\/+$/, ""));
    if (!normalized) {
      return { ok: false, error: `allowedPaths entry is not a workspace-relative path: ${entry}` };
    }
    if (!paths.includes(normalized)) paths.push(normalized);
  }
  return { ok: true, paths: paths.length > 0 ? paths : undefined };
}

/** One path segment matches a scope segment: "*" spans it, "?" one character. */
function segmentMatches(pattern: string, segment: string): boolean {
  let p = 0;
  let s = 0;
  let star = -1;
  let resume = 0;
  while (s < segment.length) {
    const next = pattern[p];
    if (p < pattern.length && (next === "?" || next === segment[s])) {
      p += 1;
      s += 1;
      continue;
    }
    if (p < pattern.length && next === "*") {
      star = p;
      p += 1;
      resume = s;
      continue;
    }
    if (star >= 0) {
      p = star + 1;
      resume += 1;
      s = resume;
      continue;
    }
    return false;
  }
  while (p < pattern.length && pattern[p] === "*") p += 1;
  return p === pattern.length;
}

/**
 * A scope entry matches a path when it is the path itself, a directory above it,
 * or a glob over its leading segments ("vite.config.*" → "vite.config.js",
 * "src/**" → "src/a/b.ts"). The planner writes scopes in the same glob style
 * the role permission check accepts (canWritePath), so the guard must read them
 * the same way: a scope it accepts must be one the executor can stage.
 */
function entryCoversPath(scope: string, segments: string[]): boolean {
  const scopeSegments = scope.split("/").filter((part) => part.length > 0);
  const match = (si: number, pi: number): boolean => {
    if (si === scopeSegments.length) return true;
    const part = scopeSegments[si];
    if (part === "**") {
      for (let next = pi; next <= segments.length; next += 1) if (match(si + 1, next)) return true;
      return false;
    }
    if (pi >= segments.length) return false;
    return segmentMatches(part, segments[pi]) && match(si + 1, pi + 1);
  };
  return match(0, 0);
}

export function isPathWithinOwnership(filePath: string, allowedPaths?: string[]): boolean {
  if (!allowedPaths || allowedPaths.length === 0) return true;
  const normalized = normalizeOwnershipEntry(filePath);
  if (!normalized) return false;
  const segments = normalized.split("/");
  return allowedPaths.some((scope) => entryCoversPath(scope, segments));
}

export function pathsOverlap(a?: string[], b?: string[]): boolean {
  if (!a || a.length === 0) return b !== undefined && b.length > 0;
  if (!b || b.length === 0) return true;
  return a.some((scopeA) =>
    b.some((scopeB) => scopeA === scopeB || scopeA.startsWith(`${scopeB}/`) || scopeB.startsWith(`${scopeA}/`))
  );
}
