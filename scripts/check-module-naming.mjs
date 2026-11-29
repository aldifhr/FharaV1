#!/usr/bin/env node
// Module naming ratchet: vague file and folder names are held to
// `scripts/module-naming.baseline.json`, so they can only shrink.
//
//   node scripts/check-module-naming.mjs            check; exit 1 on a new vague name
//   node scripts/check-module-naming.mjs --update   rewrite the baseline from the current tree
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { listSourceFiles } from "./code-budget.mjs";
import { NAMING_HELP, compareToBaseline, measureTree } from "./guards/naming.mjs";
import { REPO_ROOT } from "./guards/rules.mjs";

export const BASELINE_PATH = path.join(import.meta.dirname, "module-naming.baseline.json");

export const readBaseline = () =>
  existsSync(BASELINE_PATH) ? (JSON.parse(readFileSync(BASELINE_PATH, "utf8")).vague ?? []) : [];

/** Every source file this tree owns, with the vague segments it carries. */
export function measureRepo(root = REPO_ROOT) {
  return measureTree(listSourceFiles(root));
}

function main() {
  const found = measureRepo();
  if (process.argv.includes("--update")) {
    const vague = Object.keys(found).sort();
    writeFileSync(BASELINE_PATH, `${JSON.stringify({ vague }, null, 2)}\n`);
    console.log(`baseline updated: ${path.relative(REPO_ROOT, BASELINE_PATH)} (${vague.length} vague names)`);
    return;
  }
  const { added, removed } = compareToBaseline(found, readBaseline());
  if (removed.length > 0) {
    const verb = removed.length === 1 ? "is" : "are";
    console.log(`${removed.length} baselined vague name${removed.length === 1 ? "" : "s"} ${verb} gone; run \`pnpm run check:naming -- --update\` to lock it in.`);
  }
  if (added.length === 0) {
    console.log(`ok  module naming: ${Object.keys(found).length} vague names, all baselined`);
    return;
  }
  for (const file of added) console.error(`FAIL ${file} (${found[file].join(", ")}). ${NAMING_HELP}`);
  process.exit(1);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main();
