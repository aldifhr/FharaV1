// Oxlint ratchet: a real linter without forcing a repo-wide cleanup.
//
// The first run records the diagnostics already in the tree in
// scripts/lint-baseline.json. Every later run fails only on NEW diagnostics;
// the baseline may shrink but never silently grow. This mirrors the other
// Fhara ratchets (code budget, naming, import cycles, test hygiene).
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const baselinePath = path.join(root, "scripts", "lint-baseline.json");
const update = process.argv.includes("--update");

const run = spawnSync("pnpm", ["exec", "oxlint", ".", "--format", "json"], {
  cwd: root,
  encoding: "utf8",
  maxBuffer: 32 * 1024 * 1024,
});
if (run.error) {
  console.error(`Could not run oxlint: ${run.error.message}`);
  process.exit(1);
}
let report;
try {
  report = JSON.parse(run.stdout);
} catch {
  console.error((run.stderr || run.stdout || "oxlint produced no JSON output").slice(0, 4000));
  process.exit(1);
}

const diagnostics = Array.isArray(report.diagnostics) ? report.diagnostics : [];
const keyOf = (entry) => {
  const label = entry.labels?.[0]?.span ?? {};
  return [
    entry.code ?? "unknown",
    entry.filename ?? "",
    String(label.line ?? 0),
    String(label.column ?? 0),
    entry.message ?? "",
  ].join(" | ");
};
const current = [...new Set(diagnostics.map(keyOf))].sort();

if (update) {
  writeFileSync(baselinePath, `${JSON.stringify(current, null, 2)}\n`, "utf8");
  console.log(`Recorded ${current.length} lint diagnostics in scripts/lint-baseline.json`);
  process.exit(0);
}

let baseline;
try {
  baseline = JSON.parse(readFileSync(baselinePath, "utf8"));
} catch {
  console.error("No lint baseline. Run `pnpm run lint:baseline` once to record the current tree.");
  process.exit(1);
}
if (!Array.isArray(baseline)) {
  console.error("scripts/lint-baseline.json must be an array of diagnostic keys.");
  process.exit(1);
}

const known = new Set(baseline);
const added = current.filter((key) => !known.has(key));
const removed = baseline.filter((key) => !current.includes(key));

if (added.length > 0) {
  console.error(`FAIL ${added.length} new lint diagnostic(s):`);
  for (const key of added.slice(0, 50)) console.error(`  ${key}`);
  if (added.length > 50) console.error(`  … and ${added.length - 50} more`);
  process.exit(1);
}

console.log(`ok    lint ratchet: ${current.length} known diagnostics`);
if (removed.length > 0) {
  console.log(`note  ${removed.length} baseline entries no longer occur; run \`pnpm run lint:baseline\` to shrink it.`);
}
