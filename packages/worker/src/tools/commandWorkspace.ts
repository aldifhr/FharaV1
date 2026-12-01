import * as fs from "node:fs";
import * as path from "node:path";

/**
 * Where a shell command actually runs inside a task workspace.
 *
 * A worktree can hold its project one level down (older projects checked out
 * as `<workspace>/<project>/`), while the planner treats the workspace root as
 * the project. Prefer the directory that really owns `package.json` so npm and
 * build scripts resolve against the right project. Ambiguity falls back to the
 * root rather than guessing.
 */
export function resolveCommandCwd(workspaceRoot: string): string {
  const root = path.resolve(workspaceRoot);
  if (hasManifest(root)) return root;

  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return root;
  }

  let found: string | undefined;
  let count = 0;
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const candidate = path.join(root, entry.name);
    if (!hasManifest(candidate)) continue;
    found = candidate;
    count += 1;
  }
  return count === 1 && found ? found : root;
}

/**
 * npm walks up from the cwd to the nearest ancestor with `package.json`. Work
 * trees live under the operator's home, so an empty worktree makes `npm install`
 * silently modify the home directory. Give the command a local manifest first.
 *
 * Only install-family npm/npx commands get one; read-only commands and scripts
 * must keep failing loudly when there is no project to run them against.
 */
export function ensurePackageManifest(cwd: string, command: string, args: string[]): boolean {
  if (command !== "npm" && command !== "npx") return false;
  const subcommand = args[0];
  if (subcommand !== "install" && subcommand !== "i" && subcommand !== "add") return false;
  if (hasManifest(cwd)) return false;

  fs.writeFileSync(path.join(cwd, "package.json"), "{}\n", { flag: "wx" });
  return true;
}

function hasManifest(dir: string): boolean {
  try {
    fs.accessSync(path.join(dir, "package.json"), fs.constants.F_OK);
    return true;
  } catch {
    return false;
  }
}
