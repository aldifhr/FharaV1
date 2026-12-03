/// <reference types="vite/client" />
// GAP-THREADBEAR.MD item 1: what a task leaves open, read from Fhara's own
// rows through lib/taskLeftovers.ts.
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const SHA = "0123456789abcdef0123456789abcdef01234567";

async function setup() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const projectId = await ctx.db.insert("projects", { name: "P", workspacePath: "/tmp/p", mainBranch: "main" });
    const taskId = await ctx.db.insert("tasks", {
      projectId,
      title: "Add dark mode",
      command: "add dark mode",
      status: "running",
    });
    await ctx.db.insert("fileChanges", {
      taskId,
      projectId,
      filePath: "src/theme.ts",
      changeType: "modified",
      diff: "--- a/src/theme.ts\n+++ b/src/theme.ts\n@@ -1 +1,2 @@\n-a\n+b\n",
    });
    return { projectId, taskId };
  });
  return { t, ...ids };
}

/** The task's only file row, to stamp it the way the worker's apply does. */
async function themeFile(t: Awaited<ReturnType<typeof setup>>["t"], taskId: any) {
  return await t.run(async (ctx) =>
    ctx.db
      .query("fileChanges")
      .withIndex("by_task", (q) => q.eq("taskId", taskId))
      .first(),
  );
}

/** One apply_changes approval, as the worker's apply stage requests it. */
async function applyApproval(
  t: Awaited<ReturnType<typeof setup>>["t"],
  taskId: any,
  projectId: any,
  fields: Record<string, unknown> = {},
) {
  return await t.run(async (ctx) =>
    ctx.db.insert("approvals", {
      taskId,
      projectId,
      kind: "apply_changes",
      summary: "Apply 1 file",
      status: "pending",
      payload: { filePaths: ["src/theme.ts"] },
      ...fields,
    }),
  );
}

/** One taskPushes row, as the worker's push writes it. */
async function push(
  t: Awaited<ReturnType<typeof setup>>["t"],
  taskId: any,
  projectId: any,
  fields: Record<string, unknown> = {},
) {
  return await t.run(async (ctx) =>
    ctx.db.insert("taskPushes", {
      taskId,
      projectId,
      workerId: "w1",
      branchName: "fhara/t/add-dark-mode",
      commitSha: SHA,
      commitMessage: "Fhara: Add dark mode",
      filesChanged: 1,
      additions: 2,
      deletions: 1,
      status: "ready",
      attempts: 0,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      ...fields,
    }),
  );
}

describe("taskLeftovers.forTask", () => {
  test("a staged file is not open work while the task runs: the apply gate has not asked yet", async () => {
    const { t, taskId } = await setup();
    const view = await t.query(api.taskLeftovers.forTask, { taskId });
    expect(view).toMatchObject({ items: [], blocking: 0, info: 0, clean: true });
  });

  test("a finished task's staged file reads as never landed, with nothing left to approve", async () => {
    const { t, taskId } = await setup();
    await t.run(async (ctx) => ctx.db.patch(taskId, { status: "done" }));
    const view = await t.query(api.taskLeftovers.forTask, { taskId });
    expect(view?.items).toEqual([
      { kind: "file_change", level: "info", text: "1 changed file never landed", detail: "src/theme.ts" },
    ]);
    // A terminal task cannot raise an approval (`orchestration.requestApproval`
    // refuses it), so the row must not read as a decision the user still owes.
    expect(view?.blocking).toBe(0);
    expect(view?.info).toBe(1);
  });

  test("a file that was applied has landed, whatever stamped it approved", async () => {
    const { t, taskId } = await setup();
    await t.run(async (ctx) => {
      await ctx.db.patch(taskId, { status: "done" });
      const file = await ctx.db
        .query("fileChanges")
        .withIndex("by_task", (q) => q.eq("taskId", taskId))
        .first();
      if (file) await ctx.db.patch(file._id, { appliedAt: Date.now() });
    });
    expect(await themeFile(t, taskId)).toMatchObject({ appliedAt: expect.any(Number) });
    expect((await themeFile(t, taskId))?.approvedAt).toBeUndefined();
    expect((await t.query(api.taskLeftovers.forTask, { taskId }))?.items).toEqual([]);
  });

  test("an approval waits and settles the files it names", async () => {
    const { t, taskId, projectId } = await setup();
    const approvalId = await applyApproval(t, taskId, projectId);
    const pending = await t.query(api.taskLeftovers.forTask, { taskId });
    // One row only: the approval. The files it names are that card's business,
    // so they never read as a second decision on the same work.
    expect(pending?.items).toEqual([
      {
        kind: "approval",
        level: "blocking",
        text: "1 approval waits on you",
        detail: "Waiting for your decision: apply_changes",
      },
    ]);
    await t.run(async (ctx) => ctx.db.patch(approvalId, { status: "approved", resolvedAt: Date.now() }));
    expect((await t.query(api.taskLeftovers.forTask, { taskId }))?.items).toEqual([]);
  });

  test("an approval that left a file unapplied blocks once the task ended", async () => {
    const { t, taskId, projectId } = await setup();
    await t.run(async (ctx) => {
      await ctx.db.patch(taskId, { status: "failed" });
    });
    await applyApproval(t, taskId, projectId, { status: "approved", resolvedAt: Date.now() });
    const view = await t.query(api.taskLeftovers.forTask, { taskId });
    expect(view?.items).toEqual([
      { kind: "file_change", level: "blocking", text: "1 approved file never applied", detail: "src/theme.ts" },
    ]);
    expect(view?.blocking).toBe(1);
  });

  test("a question the team asked reads first", async () => {
    const { t, taskId } = await setup();
    await t.run(async (ctx) =>
      ctx.db.patch(taskId, { status: "waiting_input", pendingQuestion: "Which branch should it land on?" }),
    );
    expect((await t.query(api.taskLeftovers.forTask, { taskId }))?.items[0]).toEqual({
      kind: "answer",
      level: "blocking",
      text: "The team is waiting on your answer",
      detail: "Which branch should it land on?",
    });
  });

  test("a commit that is not pushed, and a pull request that is still open", async () => {
    const { t, taskId, projectId } = await setup();
    await t.run(async (ctx) => ctx.db.patch(taskId, { worktreePath: "/tmp/p/.worktrees/add-dark-mode" }));
    await push(t, taskId, projectId);
    const committed = await t.query(api.taskLeftovers.forTask, { taskId });
    expect(committed?.items.map((item) => [item.kind, item.level, item.text])).toEqual([
      ["push", "blocking", "The branch is committed but not pushed"],
    ]);

    await push(t, taskId, projectId, { status: "pushed", prNumber: 7, prState: "open", ciState: "failed" });
    const open = await t.query(api.taskLeftovers.forTask, { taskId });
    expect(open?.items.map((item) => [item.kind, item.level, item.text])).toContainEqual([
      "pull_request",
      "blocking",
      "Pull request #7 is still open",
    ]);
    expect(open?.items.find((item) => item.kind === "pull_request")?.detail).toBe("CI failed");
  });

  test("a merged pull request is not open work any more", async () => {
    const { t, taskId, projectId } = await setup();
    await push(t, taskId, projectId, { status: "pushed", prNumber: 7, prState: "merged" });
    const view = await t.query(api.taskLeftovers.forTask, { taskId });
    expect(view?.items.map((item) => item.kind)).toEqual([]);
  });

  test("a step that never finished counts once the task ended", async () => {
    const { t, taskId, projectId } = await setup();
    await t.run(async (ctx) => {
      await ctx.db.patch(taskId, { status: "done" });
      await ctx.db.insert("subtasks", {
        taskId,
        projectId,
        key: "impl",
        title: "Implement the theme",
        description: "Wire the toggle",
        kind: "code_change",
        capability: "code_change",
        dependencies: [],
        order: 1,
        status: "running",
        attempts: 1,
      });
    });
    const view = await t.query(api.taskLeftovers.forTask, { taskId });
    expect(view?.items.map((item) => [item.kind, item.level, item.text])).toContainEqual([
      "subtask",
      "blocking",
      "1 step never finished",
    ]);
    // The same ended run leaves its staged file behind as something to know,
    // not as a decision: nothing can approve it any more.
    expect(view?.items.map((item) => [item.kind, item.level])).toContainEqual(["file_change", "info"]);
  });

  test("a task that left nothing behind reads as nothing open", async () => {
    const { t, projectId } = await setup();
    const taskId = await t.run(async (ctx) =>
      ctx.db.insert("tasks", { projectId, title: "Answer a question", command: "answer", status: "done" }),
    );
    const view = await t.query(api.taskLeftovers.forTask, { taskId });
    expect(view).toMatchObject({ status: "done", items: [], blocking: 0, info: 0, clean: true });
  });

  test("a missing task reads as nothing", async () => {
    const { t, taskId } = await setup();
    await t.run(async (ctx) => ctx.db.delete(taskId));
    expect(await t.query(api.taskLeftovers.forTask, { taskId })).toBeNull();
  });
});
