import * as fs from "node:fs/promises";
import * as path from "node:path";
import { spawn } from "node:child_process";
import { buildChildEnv } from "@/api/functions/lib/childEnv";

/**
 * Environment vs code classification for a failed verification step
 * (live test 4: a worktree without node_modules failed `tsc` with TS2688,
 * the verify-fix agent could change nothing, and the task looped).
 *
 * A failure is ENVIRONMENT when nothing a code fix could do would make it
 * pass: missing dependencies / type packages, a missing binary, a missing
 * file the runner itself needs. Every error the output names must be of
 * that kind; one real code error makes the whole failure a code failure.
 */
export type VerifyFailureClass = { kind: "env"; reason: string } | { kind: "code" };

/** TypeScript error codes that only ever mean "the environment lacks something". */
const TS_ENV_CODES = new Set([
  "TS2688", // Cannot find type definition file for 'node'
  "TS6053", // File '…/node_modules/…' not found (extends / types)
]);

const TS_ERROR_LINE = /^(.*?)(?:\(\d+,\d+\)|:\d+:\d+)?:?\s*-?\s*error\s+(TS\d+):\s*(.*)$/;
const MISSING_MODULE = /Cannot find (?:module|package) ['"]([^'"]+)['"]/;

const GENERIC_ENV: Array<{ pattern: RegExp; reason: (match: RegExpMatchArray) => string }> = [
  { pattern: /\bspawn\s+(\S+)\s+ENOENT\b/, reason: (m) => `\`${m[1]}\` could not be started (ENOENT)` },
  { pattern: /(?:^|\n)\s*(?:sh|bash|zsh)(?::\s*\d+)?:\s*(?:line \d+:\s*)?([\w./@-]+):\s*(?:command )?not found/i, reason: (m) => `\`${m[1]}\` is not installed (command not found)` },
  { pattern: /\b([\w./@-]+): command not found\b/, reason: (m) => `\`${m[1]}\` is not installed (command not found)` },
  { pattern: /'([\w./@-]+)' is not recognized as an internal or external command/, reason: (m) => `\`${m[1]}\` is not installed` },
  { pattern: /npm (?:ERR!|error) (?:code )?ENOENT/i, reason: () => "npm could not find a file it needs (ENOENT)" },
  { pattern: /ENOENT[^\n]*node_modules/, reason: () => "dependencies are not installed (node_modules missing)" },
  { pattern: /ERR_MODULE_NOT_FOUND[^\n]*node_modules|node_modules[^\n]*ERR_MODULE_NOT_FOUND/, reason: () => "dependencies are not installed (node_modules missing)" },
];

function isBareModule(specifier: string): boolean {
  return !specifier.startsWith(".") && !specifier.startsWith("/") && !/^[A-Za-z]:[\\/]/.test(specifier) && !specifier.startsWith("@/") && !specifier.startsWith("~/");
}

function normalize(file: string): string {
  return file.trim().replace(/\\/g, "/").replace(/^\.\//, "");
}

/**
 * Classify a failed verification step from its output and exit code.
 * `changedFiles` are the task's workspace-relative changed files: a
 * missing-module error raised FROM a changed file is the change's own
 * doing (an import of an uninstalled package), so it stays a code failure.
 */
export function classifyVerifyFailure(input: {
  output: string;
  code: number | null;
  changedFiles?: string[];
}): VerifyFailureClass {
  const output = input.output ?? "";
  const changed = new Set((input.changedFiles ?? []).map(normalize));
  const lines = output.split(/\r?\n/);

  const tsErrors = lines
    .map((line) => TS_ERROR_LINE.exec(line.trim()))
    .filter((match): match is RegExpExecArray => match !== null);
  if (tsErrors.length > 0) {
    const reasons: string[] = [];
    for (const match of tsErrors) {
      const file = normalize(match[1] ?? "");
      const code = match[2];
      const message = match[3] ?? "";
      if (TS_ENV_CODES.has(code)) {
        reasons.push(`${code}: ${message.trim()}`);
        continue;
      }
      if (code === "TS2307" || code === "TS7016") {
        const module = MISSING_MODULE.exec(message)?.[1] ?? /module ['"]([^'"]+)['"]/.exec(message)?.[1];
        const fromChanged = file !== "" && changed.has(file);
        if (module && isBareModule(module) && (!fromChanged || module.startsWith("@types/"))) {
          reasons.push(`${code}: ${message.trim()}`);
          continue;
        }
      }
      return { kind: "code" };
    }
    return { kind: "env", reason: summarize(reasons) };
  }

  for (const rule of GENERIC_ENV) {
    const match = output.match(rule.pattern);
    if (match) return { kind: "env", reason: rule.reason(match) };
  }
  // Node runtime "Cannot find module 'vitest'" (a dependency, not a file of the change).
  const runtimeMissing = lines
    .map((line) => MISSING_MODULE.exec(line)?.[1])
    .filter((specifier): specifier is string => typeof specifier === "string");
  if (runtimeMissing.length > 0 && runtimeMissing.every(isBareModule)) {
    return { kind: "env", reason: `dependency not installed: ${[...new Set(runtimeMissing)].slice(0, 3).join(", ")}` };
  }
  if (input.code === 127) return { kind: "env", reason: "command not found (exit code 127)" };
  return { kind: "code" };
}

function summarize(reasons: string[]): string {
  const unique = [...new Set(reasons)];
  return `${unique.slice(0, 3).join("; ")}${unique.length > 3 ? ` (+${unique.length - 3} more)` : ""}`;
}

/**
 * The main checkout of a git worktree (`.git` is a file "gitdir:
 * <main>/.git/worktrees/<name>"), or null when `dir` is not a linked
 * worktree.
 */
export async function mainCheckoutOf(dir: string): Promise<string | null> {
  try {
    const stat = await fs.lstat(path.join(dir, ".git"));
    if (!stat.isFile()) return null;
    const raw = await fs.readFile(path.join(dir, ".git"), "utf-8");
    const gitdir = /^gitdir:\s*(.+)$/m.exec(raw)?.[1]?.trim();
    if (!gitdir) return null;
    const absolute = path.resolve(dir, gitdir);
    const marker = `${path.sep}.git${path.sep}worktrees${path.sep}`;
    const index = absolute.lastIndexOf(marker);
    if (index === -1) return null;
    return absolute.slice(0, index);
  } catch {
    return null;
  }
}

async function exists(target: string): Promise<boolean> {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

/** Install a package directory's dependencies with the worker's scrubbed env. */
async function installDependencies(dir: string): Promise<boolean> {
  return await new Promise<boolean>((resolve) => {
    const child = spawn("npm", ["install", "--no-package-lock", "--no-audit", "--no-fund"], {
      cwd: dir,
      env: buildChildEnv(),
      windowsHide: true,
      shell: false,
      stdio: "ignore",
    });
    const timer = setTimeout(() => {
      child.kill();
      resolve(false);
    }, 180_000);
    child.on("error", () => {
      clearTimeout(timer);
      resolve(false);
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      resolve(code === 0);
    });
  });
}

/**
 * Give a task worktree dependencies before verification runs: reuse the main
 * checkout's node_modules when it has one, otherwise install from package.json
 * into the worktree. Returns only the directories that were symlinked (those
 * are the ones the caller must restore after verification). Never throws.
 */
export async function ensureWorktreeDependencies(workspacePath: string, packageDirs: string[] = []): Promise<string[]> {
  const root = path.resolve(workspacePath);
  const main = await mainCheckoutOf(root);
  if (!main || path.resolve(main) === root) return [];
  const linked: string[] = [];
  const dirs = [...new Set([root, ...packageDirs.map((dir) => path.resolve(root, dir))])];
  for (const dir of dirs) {
    if (dir !== root && !dir.startsWith(root + path.sep)) continue;
    const rel = path.relative(root, dir);
    const target = path.join(dir, "node_modules");
    const source = path.join(main, rel, "node_modules");
    try {
      if (!(await exists(path.join(dir, "package.json")))) continue;
      // lstat: a dangling symlink still counts as "present", leave it alone.
      const present = await fs.lstat(target).then(() => true, () => false);
      if (present) continue;
      if (!(await exists(source))) {
        // Neither this worktree nor the main checkout has dependencies:
        // install them here so typecheck/build use the project's own tools.
        await installDependencies(dir);
        continue;
      }
      await fs.symlink(source, target, process.platform === "win32" ? "junction" : "dir");
      linked.push(rel === "" ? "." : rel.replace(/\\/g, "/"));
    } catch {
      // Best effort.
    }
  }
  return linked;
}

export interface LocalDependencyResult {
  attempted: boolean;
  ok: boolean;
  /**
   * Declared dependencies node_modules did not have — why the install ran.
   * Absent when node_modules itself was missing (every dependency is).
   */
  missing?: string[];
}

/** A spec that never resolves to a package installed under node_modules. */
function isLocalSpec(spec: string): boolean {
  const trimmed = spec.trim();
  return (
    trimmed.startsWith("workspace:") ||
    trimmed.startsWith("file:") ||
    trimmed.startsWith("link:") ||
    trimmed.startsWith("portal:")
  );
}

/**
 * What `dir`'s manifest declares (dependencies + devDependencies) and which of
 * those node_modules does not have. Null when the manifest is absent or does
 * not parse: that is a code failure, not a missing install.
 */
async function declaredDependencies(
  dir: string
): Promise<{ declared: number; missing: string[] } | null> {
  try {
    const manifestPath = path.join(dir, "package.json");
    if (!(await exists(manifestPath))) return null;
    const manifest = JSON.parse(await fs.readFile(manifestPath, "utf8")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const dependencies = manifest.dependencies ?? {};
    const devDependencies = manifest.devDependencies ?? {};
    const declared: Record<string, string> = { ...dependencies, ...devDependencies };
    const missing: string[] = [];
    for (const [name, spec] of Object.entries(declared)) {
      if (typeof spec !== "string" || isLocalSpec(spec)) continue;
      // A scoped name is one directory down (@scope/pkg).
      const installed = await fs.lstat(path.join(dir, "node_modules", ...name.split("/"))).then(
        () => true,
        () => false
      );
      if (!installed) missing.push(name);
    }
    return { declared: Object.keys(declared).length, missing };
  } catch {
    return null;
  }
}

/**
 * Give a local (non-worktree) task its declared dependencies before
 * verification. `ensureWorktreeDependencies` already does this for isolated
 * tasks; a project-checkout task used to skip it, so a build check was recorded
 * as environment-skipped while the task still finished as done. Malformed
 * manifests and absent declarations are left alone — those are code failures,
 * not missing dependencies.
 *
 * node_modules existing is not enough: a change that adds a dependency to
 * package.json and installs nothing leaves every check importing it failing
 * with "failed to resolve import", a failure no fixer can edit away (live run:
 * framer-motion added to a landing page, the build failed twice, and the run
 * replanned into a subtask that had to edit the lockfile by hand).
 */
export async function ensureLocalDependencies(
  workspacePath: string,
  packageDirs: string[] = []
): Promise<LocalDependencyResult> {
  const root = path.resolve(workspacePath);
  const dirs = [...new Set([root, ...packageDirs.map((dir) => path.resolve(root, dir))])];
  for (const dir of dirs) {
    if (dir !== root && !dir.startsWith(root + path.sep)) continue;
    try {
      const manifest = await declaredDependencies(dir);
      if (!manifest || manifest.declared === 0) continue;
      const present = await fs.lstat(path.join(dir, "node_modules")).then(
        () => true,
        () => false
      );
      if (present && manifest.missing.length === 0) continue;
      return {
        attempted: true,
        ok: await installDependencies(dir),
        ...(manifest.missing.length > 0 ? { missing: manifest.missing.slice(0, 10) } : {}),
      };
    } catch {
      // Best effort: the build check will report the real code failure.
    }
  }
  return { attempted: false, ok: true };
}

/**
 * The run-state verification status for a set of checks: any failure is
 * "failed"; otherwise an environment-skipped check makes it "skipped_env"
 * (with the reasons as details, so acceptance and approval show them);
 * all passed is "passed"; anything else "skipped". Shared by the verify loop and finalize.
 */
export function verificationStatus(
  checks: Array<{ name: string; status: string; details?: string; environment?: string }>
): { status: "passed" | "failed" | "skipped" | "skipped_env"; details?: string } {
  const failed = checks.filter((c) => c.status === "failed");
  if (failed.length > 0) {
    return { status: "failed", details: failed.map((c) => `${c.name}: ${c.details ?? ""}`).join("; ") || undefined };
  }
  const env = checks.filter((c) => c.environment);
  if (env.length > 0) {
    return { status: "skipped_env", details: env.map((c) => `${c.name}: ${c.environment}`).join("; ") };
  }
  const allPassed = checks.length > 0 && checks.every((c) => c.status === "passed");
  return { status: allPassed ? "passed" : "skipped" };
}

