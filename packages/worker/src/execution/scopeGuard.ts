/**
 * Scope guard (live test 4): cheap, heuristic checks that a prepared change
 * stays inside what the request asked for, run before apply / approval.
 *
 *  - deleted_test:      an existing test file deleted, or existing test
 *                       cases (`it(…)` / `test(…)`) dropped from one;
 *  - removed_export:    an exported symbol of an existing source file gone;
 *  - weakened_test:     an existing test file kept but weakened: `.skip` /
 *                       `.only` / `xit` / `fdescribe` added, or assertions
 *                       (`expect(` / `assert(`) removed (R3, SWE-agent
 *                       "if you have modified any TEST files, revert them").
 *
 * The guard reads the change, never the request's words: "remove that test"
 * means the same in English, Indonesian, Thai or Chinese, and reading the
 * request is the planner's job. Findings are warnings: they are shown on the
 * approval and sent back to the implementer once, never a hard block.
 */

export type ScopeViolationCode = "deleted_test" | "weakened_test" | "removed_export";

export interface ScopeViolation {
  code: ScopeViolationCode;
  filePath: string;
  message: string;
}

export interface ScopeChange {
  filePath: string;
  changeType: string;
  oldContent?: string;
  newContent?: string;
}

const TEST_FILE = /(?:^|\/)(?:__tests__|tests?)\/|[._-](?:test|spec)\.[cm]?[jt]sx?$|(?:^|\/)test_[\w-]+\.py$|_test\.(?:py|go)$/i;
const JS_FILE = /\.(?:[cm]?[jt]sx?|vue|svelte)$/i;

export function testCaseNames(source: string): string[] {
  const names: string[] = [];
  const pattern = /\b(?:it|test|describe)(?:\.(?:only|skip|todo|concurrent|each\([^)]*\)))*\s*\(\s*(["'`])((?:\\.|(?!\1)[^\\])*)\1/g;
  for (const match of source.matchAll(pattern)) names.push(match[2].trim());
  // Python: def test_x(
  for (const match of source.matchAll(/^\s*(?:async\s+)?def\s+(test_\w+)\s*\(/gm)) names.push(match[1]);
  return names;
}

const SKIP_MARK = /\b(?:it|test|describe|suite|context)\.(?:skip|todo)\b|\b(?:xit|xtest|xdescribe|xcontext)\s*\(/g;
const ONLY_MARK = /\b(?:it|test|describe|suite|context)\.only\b|\b(?:fit|fdescribe)\s*\(/g;
const ASSERTION = /\bexpect\s*\(|\bexpect\.(?:assertions|hasAssertions)\s*\(|\bassert(?:\.\w+)?\s*\(|\.should\b/g;

/** How a JS/TS test file skips, focuses and asserts (comments ignored). */
export function testStrength(source: string): { skips: number; onlys: number; assertions: number } {
  const code = stripComments(source);
  return {
    skips: code.match(SKIP_MARK)?.length ?? 0,
    onlys: code.match(ONLY_MARK)?.length ?? 0,
    assertions: code.match(ASSERTION)?.length ?? 0,
  };
}

/** Exported symbol names of a JS/TS module (ESM and CommonJS forms). */
export function exportedSymbols(source: string): string[] {
  const names = new Set<string>();
  const add = (name: string | undefined) => {
    const trimmed = name?.trim();
    if (trimmed && /^[A-Za-z_$][\w$]*$/.test(trimmed)) names.add(trimmed);
  };
  const code = stripComments(source);
  for (const m of code.matchAll(/\bexport\s+(?:declare\s+)?(?:default\s+)?(?:async\s+)?(?:function\*?|class|const|let|var|interface|type|enum|abstract\s+class)\s+([A-Za-z_$][\w$]*)/g)) add(m[1]);
  if (/\bexport\s+default\b/.test(code)) names.add("default");
  for (const m of code.matchAll(/\bexport\s*(?:type\s*)?\{([^}]*)\}/g)) {
    for (const part of m[1].split(",")) add(part.split(/\s+as\s+/).pop());
  }
  for (const m of code.matchAll(/\bmodule\.exports\s*=\s*\{([^}]*)\}/g)) {
    for (const part of m[1].split(",")) add(part.split(":")[0]);
  }
  for (const m of code.matchAll(/\bmodule\.exports\s*=\s*([A-Za-z_$][\w$]*)\s*;?/g)) add(m[1]);
  for (const m of code.matchAll(/\b(?:module\.)?exports\.([A-Za-z_$][\w$]*)\s*=/g)) add(m[1]);
  return [...names];
}

/**
 * JS/TS source with comments removed (strings and template literals kept).
 * Approximate: regex literals are not tokenized.
 */
export function stripComments(source: string): string {
  let out = "";
  let i = 0;
  let quote: string | null = null;
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
    if (quote) {
      out += ch;
      if (ch === "\\") {
        out += next ?? "";
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === "/" && next === "/") {
      while (i < source.length && source[i] !== "\n") i += 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      const end = source.indexOf("*/", i + 2);
      i = end === -1 ? source.length : end + 2;
      out += " ";
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

/** Code with comments and all whitespace removed (formatting-only edits compare equal). */
/** Scope violations of a prepared change set (the change is read, not the request's words). */
export function scopeViolations(changes: ReadonlyArray<ScopeChange>): ScopeViolation[] {
  const violations: ScopeViolation[] = [];

  for (const change of changes) {
    const filePath = change.filePath.replace(/\\/g, "/");
    const isTest = TEST_FILE.test(filePath);
    const oldContent = change.oldContent ?? "";
    const newContent = change.newContent ?? "";

    if (change.changeType === "deleted") {
      if (isTest) {
        violations.push({ code: "deleted_test", filePath, message: `deletes the existing test file ${filePath}` });
      } else if (!isTest && JS_FILE.test(filePath)) {
        const exported = exportedSymbols(oldContent);
        if (exported.length > 0) {
          violations.push({
            code: "removed_export",
            filePath,
            message: `deletes ${filePath}, which exports ${exported.slice(0, 5).join(", ")}`,
          });
        }
      }
      continue;
    }
    if (change.changeType !== "modified" || change.oldContent === undefined) continue;

    if (isTest) {
      const before = testCaseNames(oldContent);
      const after = new Set(testCaseNames(newContent));
      const dropped = [...new Set(before.filter((name) => !after.has(name)))];
      if (dropped.length > 0) {
        violations.push({
          code: "deleted_test",
          filePath,
          message: `drops existing test case(s) from ${filePath}: ${dropped
            .slice(0, 5)
            .map((name) => `"${name}"`)
            .join(", ")}${dropped.length > 5 ? ", …" : ""}`,
        });
      }
    }
    if (isTest && JS_FILE.test(filePath)) {
      const before = testStrength(oldContent);
      const after = testStrength(newContent);
      const reasons: string[] = [];
      if (after.skips > before.skips) reasons.push(`adds ${after.skips - before.skips} skipped test(s) (.skip / xit)`);
      if (after.onlys > before.onlys) reasons.push(`adds ${after.onlys - before.onlys} focused test(s) (.only / fit), which silently skips the rest`);
      if (after.assertions < before.assertions) {
        reasons.push(`removes ${before.assertions - after.assertions} assertion(s) (expect / assert)`);
      }
      if (reasons.length > 0) {
        violations.push({ code: "weakened_test", filePath, message: `weakens the existing tests in ${filePath}: ${reasons.join("; ")}` });
      }
    }
    if (!isTest && JS_FILE.test(filePath)) {
      const after = new Set(exportedSymbols(newContent));
      const removed = exportedSymbols(oldContent).filter((name) => !after.has(name));
      if (removed.length > 0) {
        violations.push({
          code: "removed_export",
          filePath,
          message: `removes exported symbol(s) from ${filePath}: ${removed.slice(0, 5).join(", ")}`,
        });
      }
    }
  }
  return violations;
}

/** One warning paragraph for the approval / diff, or null when clean. */
export function scopeWarning(violations: ReadonlyArray<ScopeViolation>): string | null {
  if (violations.length === 0) return null;
  const lines = violations.slice(0, 6).map((violation) => `- ${violation.message}`);
  if (violations.length > 6) lines.push(`- …and ${violations.length - 6} more`);
  return `Scope check: this change goes beyond the request:\n${lines.join("\n")}`;
}

/** Feedback for the implementer's one corrective retry. */
export function scopeRetryFeedback(violations: ReadonlyArray<ScopeViolation>): string {
  return [
    "Your previous answer was REJECTED by the scope guard because it changed more than the request asked:",
    ...violations.slice(0, 8).map((violation) => `- ${violation.message}`),
    "Return the corrected file changes JSON. Keep every existing test case, assertion and exported symbol, do not add .skip / .only to tests, and keep the existing documentation. For a documentation/comment-only request, change comments only: leave the code (and therefore its behaviour and output) exactly as it is.",
  ].join("\n");
}
