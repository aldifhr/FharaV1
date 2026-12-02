import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { ensureLocalDependencies } from "@/execution/verifyEnv";
import { runVerification } from "@/execution/verification";
import { verificationStatus } from "@/execution/verifyEnv";

let root: string;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "fhara-local-deps-"));
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await fs.rm(root, { recursive: true, force: true });
});

async function manifest(dependencies: Record<string, string>): Promise<void> {
  await fs.writeFile(
    path.join(root, "package.json"),
    JSON.stringify({ name: "smoke", dependencies }, null, 2),
    "utf8"
  );
}

/** A fake npm on PATH: no registry, no quota, just a chosen exit code. */
async function fakeNpm(exitCode: number): Promise<void> {
  const bin = path.join(root, "bin");
  await fs.mkdir(bin, { recursive: true });
  const file = path.join(bin, "npm");
  await fs.writeFile(file, `#!/bin/sh\nexit ${exitCode}\n`, { mode: 0o755 });
  vi.stubEnv("PATH", `${bin}:${process.env.PATH ?? ""}`);
}

describe("ensureLocalDependencies", () => {
  it("does nothing without a manifest or declared dependencies", async () => {
    expect(await ensureLocalDependencies(root)).toEqual({ attempted: false, ok: true });
    await manifest({});
    expect(await ensureLocalDependencies(root)).toEqual({ attempted: false, ok: true });
  });

  it("does nothing when the declared dependencies are installed", async () => {
    await manifest({ react: "^19.0.0" });
    await fs.mkdir(path.join(root, "node_modules", "react"), { recursive: true });
    expect(await ensureLocalDependencies(root)).toEqual({ attempted: false, ok: true });
  });

  it("installs a dependency the manifest declares that node_modules does not have", async () => {
    // Live run: a change added framer-motion to package.json and nothing
    // installed it, so the build failed with "failed to resolve import".
    await manifest({ react: "^19.0.0", "framer-motion": "^12.0.0" });
    await fs.mkdir(path.join(root, "node_modules", "react"), { recursive: true });
    await fakeNpm(0);
    expect(await ensureLocalDependencies(root)).toEqual({
      attempted: true,
      ok: true,
      missing: ["framer-motion"],
    });
  });

  it("installs declared dependencies in a local checkout", async () => {
    await manifest({ react: "^19.0.0", vite: "^6.0.0" });
    await fakeNpm(0);
    expect(await ensureLocalDependencies(root)).toEqual({
      attempted: true,
      ok: true,
      missing: ["react", "vite"],
    });
  });
});

describe("verification after a failed local install", () => {
  it("records a failed check instead of an environment skip", async () => {
    await manifest({ react: "^19.0.0" });
    await fakeNpm(1);
    const checks: Array<{ name: string; status: string }> = [];
    const result = await runVerification({ workspacePath: root, changedFiles: ["package.json"], baseline: false, onCheck: (check) => { checks.push({ name: check.name, status: check.status }); } });
    expect(checks).toContainEqual({ name: "dependencies:install", status: "failed" });
    expect(verificationStatus(result.checks).status).toBe("failed");
  });
});
