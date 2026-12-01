import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { ensurePackageManifest, resolveCommandCwd } from "@/tools/commandWorkspace";
import { runCommand } from "@/tools/runCommand";

let root: string;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "fhara-cwd-test-"));
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

async function manifestIn(dir: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, "package.json"), "{}\n");
}

describe("resolveCommandCwd", () => {
  it("uses the workspace root when it owns the manifest", async () => {
    await manifestIn(root);
    await manifestIn(path.join(root, "nested"));
    expect(resolveCommandCwd(root)).toBe(path.resolve(root));
  });

  it("uses the single nested project when the root has no manifest", async () => {
    const nested = path.join(root, "DemoApp");
    await manifestIn(nested);
    expect(resolveCommandCwd(root)).toBe(nested);
  });

  it("falls back to the root when there is no manifest or more than one", async () => {
    expect(resolveCommandCwd(root)).toBe(path.resolve(root));
    await manifestIn(path.join(root, "one"));
    await manifestIn(path.join(root, "two"));
    expect(resolveCommandCwd(root)).toBe(path.resolve(root));
  });
});

describe("ensurePackageManifest", () => {
  it("writes a local manifest for npm install family commands", async () => {
    expect(ensurePackageManifest(root, "npm", ["install", "vite", "react"])).toBe(true);
    expect(await fs.readFile(path.join(root, "package.json"), "utf8")).toBe("{}\n");
    expect(ensurePackageManifest(root, "npm", ["i", "nanoid"])).toBe(false);
    expect(ensurePackageManifest(root, "npm", ["add", "react"])).toBe(false);
  });

  it("leaves other commands and existing manifests alone", async () => {
    expect(ensurePackageManifest(root, "npm", ["run", "test"])).toBe(false);
    expect(ensurePackageManifest(root, "git", ["status"])).toBe(false);
    await expect(fs.access(path.join(root, "package.json"))).rejects.toThrow();

    await manifestIn(root);
    expect(ensurePackageManifest(root, "npm", ["install", "vite"])).toBe(false);
    expect(await fs.readFile(path.join(root, "package.json"), "utf8")).toBe("{}\n");
  });
});

describe("runCommand keeps npm inside the task workspace", () => {
  it("creates the manifest in the command cwd, not in an ancestor", async () => {
    // Simulates a worktree under $HOME: an ancestor owns a manifest while the
    // task workspace does not. Before the fix npm installed into that ancestor.
    await fs.writeFile(path.join(root, "package.json"), '{"dependencies":{}}\n');
    const worktree = path.join(root, "worktree");
    await fs.mkdir(worktree);

    await runCommand(worktree, "npm", ["install", "--dry-run", "--offline", "nanoid"], { approved: true });

    expect(await fs.readFile(path.join(worktree, "package.json"), "utf8")).toBe("{}\n");
    expect(await fs.readFile(path.join(root, "package.json"), "utf8")).toBe('{"dependencies":{}}\n');
  });
});
