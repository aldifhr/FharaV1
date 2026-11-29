// Test hygiene rules for `scripts/check-test-hygiene.mjs`.
//
// The rules are adapted from t3code's `docs/internals/15_testing.md`
// (https://github.com/pingdotgg/t3code); no code copied.
//
//   - a focused test (`.only`) silently disables the rest of the file;
//   - an unconditional `.skip` / `.todo` hides a test instead of fixing it;
//   - a per-test timeout means the test waits instead of awaiting the milestone.
//
// The rules read the TypeScript AST, so `it.skip` inside a string literal is
// data (a guard test asserting the pattern) and not a directive.
import { loadTypeScript } from "./rules.mjs";

export const QUARANTINE_MARKERS = ["quarantine:"];
export const SLOW_MARKERS = ["slow:"];

const TEST_FUNCTIONS = new Set(["it", "test", "describe"]);

/** Test files the rules apply to: Vitest suites and the Playwright specs. */
export const isTestFile = (file) =>
  [".test.ts", ".test.tsx", ".test.mjs", ".spec.ts", ".spec.tsx", ".spec.mjs"].some((suffix) => file.endsWith(suffix));

/** Playwright's `test.skip(condition, why)` is a runtime guard, not a committed skip. */
export const isPlaywrightFile = (file) =>
  file.includes("/e2e/") || [".spec.ts", ".spec.tsx", ".spec.mjs"].some((suffix) => file.endsWith(suffix));

/** True when the line, or one of the three above it, names the marker. */
export function hasMarker(lines, index, markers) {
  if (markers.length === 0) return false;
  for (let offset = 0; offset <= 3; offset++) {
    const line = lines[index - offset];
    if (line === undefined) break;
    for (const marker of markers) if (line.includes(marker)) return true;
  }
  return false;
}

/** `[{ line, rule, reasoned }]` for one test file. `line` is 1-based. */
export function testDirectives(text, file) {
  const ts = loadTypeScript();
  const scriptKind = file.endsWith("x") ? ts.ScriptKind.TSX : file.endsWith(".mjs") ? ts.ScriptKind.JS : ts.ScriptKind.TS;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKind);
  const lines = text.split("\n");
  const playwright = isPlaywrightFile(file);
  const found = [];

  const report = (node, rule, markers) => {
    const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line;
    found.push({ line: line + 1, rule, reasoned: hasMarker(lines, line, markers) });
  };

  const visit = (node) => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      if (ts.isIdentifier(callee) && TEST_FUNCTIONS.has(callee.text) && node.arguments.length >= 3) {
        report(node, "timeout", SLOW_MARKERS);
      } else if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && TEST_FUNCTIONS.has(callee.expression.text)) {
        const name = callee.name.text;
        if (name === "only") report(node, "only", []);
        else if (name === "todo" || name === "retry") report(node, name, QUARANTINE_MARKERS);
        else if (name === "skip" && (!playwright || node.arguments.length === 0)) report(node, "skip", QUARANTINE_MARKERS);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found.sort((a, b) => a.line - b.line || (a.rule < b.rule ? -1 : 1));
}
