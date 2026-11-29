#!/usr/bin/env node
// Changed-path gate: run the checks the changed paths need, print only failures.
//
// The shape is adapted from Orca's `check:changed` gate
// (https://github.com/stablyai/orca): one command, a per-path selection, failures
// only. No code copied.
//
//   node scripts/check-changed.mjs                 against HEAD (uncommitted and untracked)
//   node scripts/check-changed.mjs --base=origin/main
//   node scripts/check-changed.mjs --list          print the selection, run nothing
import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { CHECKS, parseNameStatus, selectChecks } from "./guards/changed-checks.mjs";
import { REPO_ROOT } from "./guards/rules.mjs";

const MAX_BUFFER = 64 * 1024 * 1024;
const TAIL_LINES = 40;
const CODEGEN_MISSING = "_generated";

const readGit = (args) =>
  execFileSync("git", args, { cwd: REPO_ROOT, encoding: "utf8", maxBuffer: MAX_BUFFER });

export function parseArgs(argv) {
  const args = { base: "HEAD", list: false };
  for (const arg of argv) {
    if (arg === "--list") args.list = true;
    else if (arg.startsWith("--base=")) args.base = arg.slice("--base=".length);
    else throw new Error(`unknown argument: ${arg} (try --base=<ref> or --list)`);
  }
  if (args.base.length === 0) throw new Error("--base needs a revision");
  return args;
}

/** Untracked files count as added: they are new modules the gate has to see. */
export function collectChanges(base) {
  const status = parseNameStatus(readGit(["diff", "--name-status", base, "--"]));
  const untracked = readGit(["ls-files", "--others", "--exclude-standard"]).split("\n").filter(Boolean).sort();
  return {
    base,
    changed: [...new Set([...status.changed, ...untracked])].sort(),
    added: [...status.added, ...untracked],
    removed: status.removed,
    renamed: status.renamed,
    untracked,
  };
}

export function tail(text, lines = TAIL_LINES) {
  const all = text.split("\n");
  return (all.length > lines ? all.slice(all.length - lines) : all).join("\n").trimEnd();
}

function runCheck(id) {
  const check = CHECKS[id];
  const started = Date.now();
  const result = spawnSync(check.command[0], check.command.slice(1), {
    cwd: REPO_ROOT,
    encoding: "utf8",
    maxBuffer: MAX_BUFFER,
  });
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  if (result.status === 0) {
    console.log(`ok    ${check.label} (${seconds}s)`);
    return null;
  }
  console.error(`FAIL  ${check.label} (${seconds}s)`);
  console.error(tail(output));
  if (output.includes(CODEGEN_MISSING)) {
    console.error("→ the generated client is missing: run `pnpm run codegen:offline` once, then rerun this gate.");
  }
  return check.label;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const changes = collectChanges(args.base);
  const { checks, notes } = selectChecks(changes);
  const count = changes.changed.length;
  console.log(`base ${args.base}: ${count} changed file${count === 1 ? "" : "s"} (${changes.untracked.length} untracked)`);
  for (const id of checks) console.log(`  ${CHECKS[id].label.padEnd(16)} ${CHECKS[id].why}`);
  if (args.list) return;

  const failed = [];
  for (const id of checks) {
    const label = runCheck(id);
    if (label) failed.push(label);
  }
  for (const note of notes) console.log(`note  ${note}`);

  if (failed.length === 0) {
    console.log(`ok    check:changed: ${checks.length} check${checks.length === 1 ? "" : "s"} passed`);
    return;
  }
  console.error(`\n${failed.length} of ${checks.length} checks failed: ${failed.join(", ")}`);
  process.exit(1);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main();
