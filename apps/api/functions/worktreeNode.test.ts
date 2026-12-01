/// <reference types="vite/client" />
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { runtimeTest } from "@fhara/runtime/test";
import { afterEach, describe, expect, test } from "vitest";
import { internal } from "@fhara/runtime/api";
import schema from "./schema";
import { isWorktreeRegistered } from "./worktreeNode";

const modules = import.meta.glob("./**/*.ts");
const roots: string[] = [];

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

async function setup() {
  const repo = mkdtempSync(path.join(os.tmpdir(), "fhara-wt-repo-"));
  const worktrees = mkdtempSync(path.join(os.tmpdir(), "fhara-wt-base-"));
  roots.push(repo, worktrees);
  git(repo, ["init", "-q"]);
  git(repo, ["config", "user.email", "test@example.test"]);
  git(repo, ["config", "user.name", "Test"]);
  writeFileSync(path.join(repo, "README.md"), "hello\n");
  git(repo, ["add", "README.md"]);
  git(repo, ["commit", "-qm", "init"]);
  const mainBranch = git(repo, ["branch", "--show-current"]) || "master";

  const t = runtimeTest(schema, modules);
  const projectId = await t.run((ctx) =>
    ctx.db.insert("projects", {
      name: "P",
      workspacePath: repo,
      worktreesPath: worktrees,
      mainBranch,
      createdAt: 1,
    }),
  );
  const taskId = await t.run((ctx) =>
    ctx.db.insert("tasks", { projectId, title: "Work", command: "work", status: "queued", createdAt: 1, updatedAt: 1 }),
  );
  return { t, repo, worktrees, projectId, taskId };
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("isWorktreeRegistered", () => {
  test("matches the exact path on a porcelain line, including spaces", () => {
    const porcelain = "worktree /repo\nHEAD abc\nbranch refs/heads/main\n\nworktree /tmp/my worktree\nHEAD def\n";
    expect(isWorktreeRegistered(porcelain, "/tmp/my worktree")).toBe(true);
    expect(isWorktreeRegistered(porcelain, "/tmp/my work")).toBe(false);
  });
});

describe("plan 051: recover a swept worktree on its existing branch", () => {
  test("re-registers the worktree and persists it on the task", async () => {
    const { t, repo, projectId, taskId } = await setup();
    const first = await t.action(internal.worktreeNode.createBranch, { taskId, projectId });
    expect(first).toMatchObject({ created: true });
    const wtPath = (first as { worktreePath: string }).worktreePath;
    expect(isWorktreeRegistered(git(repo, ["worktree", "list", "--porcelain"]), wtPath)).toBe(true);

    git(repo, ["worktree", "remove", "--force", wtPath]);
    expect(isWorktreeRegistered(git(repo, ["worktree", "list", "--porcelain"]), wtPath)).toBe(false);

    const recovered = await t.action(internal.worktreeNode.createBranch, { taskId, projectId });
    expect(recovered).toMatchObject({ recovered: true });
    expect(isWorktreeRegistered(git(repo, ["worktree", "list", "--porcelain"]), wtPath)).toBe(true);
    const task = await t.run((ctx) => ctx.db.get(taskId));
    expect(task?.worktreePath).toBe(wtPath);
  });

  test("refuses an occupied path that is not a worktree without deleting it", async () => {
    const { t, repo, projectId, taskId } = await setup();
    const first = await t.action(internal.worktreeNode.createBranch, { taskId, projectId });
    const wtPath = (first as { worktreePath: string }).worktreePath;
    git(repo, ["worktree", "remove", "--force", wtPath]);
    mkdirSync(wtPath, { recursive: true });
    const keep = path.join(wtPath, "keep.txt");
    writeFileSync(keep, "keep\n");

    await expect(t.action(internal.worktreeNode.createBranch, { taskId, projectId })).rejects.toThrow(/could not re-register/);
    expect(await t.run((ctx) => ctx.db.get(taskId))).toBeTruthy();
    expect(await import("node:fs/promises").then((fs) => fs.readFile(keep, "utf8"))).toBe("keep\n");
  });
});

describe("plan 052: shared-checkout guard and cleanup settings", () => {
  test("a merge is blocked while another active task uses the shared checkout", async () => {
    const { t, projectId, taskId } = await setup();
    const created = await t.action(internal.worktreeNode.createBranch, { taskId, projectId });
    expect(created).toMatchObject({ created: true });
    const otherId = await t.run((ctx) =>
      ctx.db.insert("tasks", { projectId, title: "Another local task", command: "x", status: "running", createdAt: 1, updatedAt: 1 }),
    );
    await expect(t.action(internal.worktreeNode.mergeBranch, { taskId })).rejects.toThrow(/shared checkout/);
    const task = await t.run((ctx) => ctx.db.get(otherId));
    expect(task?.title).toBe("Another local task");
  });

  test("the sweep honours off and custom per-project retention", async () => {
    const { t, projectId, taskId } = await setup();
    const old = Date.now() - 200 * 60 * 60 * 1000;
    await t.run((ctx) =>
      ctx.db.patch(taskId, { status: "done", worktreePath: "/tmp/never-read", updatedAt: old }),
    );
    const base = { now: Date.now(), retentionMs: 60 * 60 * 1000 };
    expect((await t.query(internal.orchestration.listStaleWorktreeTasks, base)).map((row) => row.taskId)).toContain(taskId);
    expect(
      (await t.query(internal.orchestration.listStaleWorktreeTasks, { ...base, excludedProjects: [projectId] })).map((row) => row.taskId),
    ).not.toContain(taskId);
    expect(
      (
        await t.query(internal.orchestration.listStaleWorktreeTasks, {
          ...base,
          retentionByProject: { [projectId]: 500 * 60 * 60 * 1000 },
        })
      ).map((row) => row.taskId),
    ).not.toContain(taskId);
  });
});
