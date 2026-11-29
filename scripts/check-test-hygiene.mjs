#!/usr/bin/env node
// Test hygiene ratchet: focused tests, unreasoned skips and per-test timeouts are
// held to `scripts/test-hygiene.baseline.json`, so they can only shrink.
//
// The rules are adapted from t3code's `docs/internals/15_testing.md`
// (https://github.com/pingdotgg/t3code); no code copied.
//
//   node scripts/check-test-hygiene.mjs            check; exit 1 on a new finding
//   node scripts/check-test-hygiene.mjs --update   rewrite the baseline from the current tree
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { listSourceFiles } from "./code-budget.mjs";
import { REPO_ROOT } from "./guards/rules.mjs";
import { isTestFile, testDirectives } from "./guards/testHygiene.mjs";

export const BASELINE_PATH = path.join(import.meta.dirname, "test-hygiene.baseline.json");

export const RULE_HELP = {
  only: "A focused test (`.only`) silently disables every other test in the file. Remove it before committing.",
  todo: "A `.todo` test asserts nothing. Write it, or record it with `// quarantine: <issue> <why>` on the line above.",
  skip: "An unconditional `.skip` hides a test. Fix it, or record it with `// quarantine: <issue> <why>` on the line above.",
  retry: "A retried test hides a race. Fix the race, or record it with `// quarantine: <issue> <why>` on the line above.",
  timeout: "A per-test timeout means the test waits instead of awaiting the milestone. Await the persisted event or the drained worker, or record it with `// slow: <why>` on the line above.",
};

export const readBaseline = () =>
  existsSync(BASELINE_PATH) ? (JSON.parse(readFileSync(BASELINE_PATH, "utf8")).rules ?? {}) : {};

/** Unreasoned findings in the tree, `[{ file, rule, line }]`. */
export function measureRepo(root = REPO_ROOT) {
  const findings = [];
  for (const file of listSourceFiles(root)) {
    if (!isTestFile(file)) continue;
    const text = readFileSync(path.join(root, file), "utf8");
    for (const finding of testDirectives(text, file)) {
      if (finding.reasoned) continue;
      findings.push({ file, rule: finding.rule, line: finding.line });
    }
  }
  return findings;
}

/** `{ file: { rule: count } }`, the shape the baseline stores. */
export function countFindings(findings) {
  const counts = {};
  for (const { file, rule } of findings) {
    counts[file] ??= {};
    counts[file][rule] = (counts[file][rule] ?? 0) + 1;
  }
  return counts;
}

/** Findings over the baseline; `.only` never has one. */
export function compareCounts(found, baseline) {
  const problems = [];
  for (const [file, rules] of Object.entries(found)) {
    for (const [rule, count] of Object.entries(rules)) {
      const allowed = baseline[file]?.[rule] ?? 0;
      if (rule === "only" || count > allowed) problems.push({ file, rule, count, allowed });
    }
  }
  return problems;
}

/** Baseline entries that dropped, so a stale baseline gets a hint rather than silence. */
export function countImprovements(found, baseline) {
  const improved = [];
  for (const [file, rules] of Object.entries(baseline)) {
    for (const [rule, allowed] of Object.entries(rules)) {
      const count = found[file]?.[rule] ?? 0;
      if (count < allowed) improved.push({ file, rule, count, allowed });
    }
  }
  return improved;
}

function main() {
  const findings = measureRepo();
  const counted = countFindings(findings);
  if (process.argv.includes("--update")) {
    writeFileSync(BASELINE_PATH, `${JSON.stringify({ rules: counted }, null, 2)}\n`);
    console.log(`baseline updated: ${path.relative(REPO_ROOT, BASELINE_PATH)} (${findings.length} findings)`);
    return;
  }
  const baseline = readBaseline();
  const improved = countImprovements(counted, baseline);
  if (improved.length > 0) {
    console.log(`${improved.length} baseline entr${improved.length === 1 ? "y has" : "ies have"} improved; run \`pnpm run check:test-hygiene -- --update\` to lock it in.`);
  }
  const problems = compareCounts(counted, baseline);
  if (problems.length === 0) {
    console.log(`ok  test hygiene: ${findings.length} baselined finding${findings.length === 1 ? "" : "s"}, none over`);
    return;
  }
  for (const { file, rule, count, allowed } of problems) {
    const lines = findings.filter((finding) => finding.file === file && finding.rule === rule).map((finding) => finding.line);
    console.error(`FAIL ${file}:${lines.join(",")} ${rule} (${count} > ${allowed}). ${RULE_HELP[rule]}`);
  }
  process.exit(1);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main();
