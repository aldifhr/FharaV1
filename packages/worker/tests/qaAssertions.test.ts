import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { checkPackageInstalled } from "@/execution/qaAssertions";

/** Package-install assertions must prove installation, not a manifest edit. */

let workspace: string;

beforeEach(async () => {
  workspace = await fs.mkdtemp(path.join(os.tmpdir(), "fhara-qa-assertion-"));
});

afterEach(async () => {
  await fs.rm(workspace, { recursive: true, force: true });
});

async function writeJson(relativePath: string, value: unknown): Promise<void> {
  const target = path.join(workspace, relativePath);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, JSON.stringify(value), "utf8");
}

describe("requirement-linked package assertion", () => {
  it("passes only when the dependency is declared and installed", async () => {
    const name = "@heroicons/react";
    await writeJson("package.json", { dependencies: { [name]: "^2.0.0" } });
    await writeJson(`node_modules/${name}/package.json`, { name });

    expect(await checkPackageInstalled(workspace, name)).toEqual({ installed: true, declared: true });

    await fs.rm(path.join(workspace, "node_modules"), { recursive: true, force: true });
    expect(await checkPackageInstalled(workspace, name)).toEqual({ installed: false, declared: true });

    await writeJson("package.json", { dependencies: {} });
    expect(await checkPackageInstalled(workspace, name)).toEqual({ installed: false, declared: false });
  });

  it("refuses a path outside the workspace", async () => {
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), "fhara-qa-outside-"));
    await writeJson("package.json", { dependencies: {} });
    try {
      await expect(checkPackageInstalled(workspace, `../../${path.basename(outside)}/pkg`)).resolves.toEqual({
        installed: false,
        declared: false,
      });
    } finally {
      await fs.rm(outside, { recursive: true, force: true });
    }
  });
});
