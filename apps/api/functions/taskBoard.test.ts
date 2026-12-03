/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";

/** Central task management: `taskBoard.board`, and the two writes it owns. */

const modules = import.meta.glob("./**/*.ts");

async function seed() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const frontend = await ctx.db.insert("agents", { name: "Nadia", role: "frontend", status: "idle" });
    const backend = await ctx.db.insert("agents", { name: "Rangga", role: "backend", status: "idle" });
    const outsider = await ctx.db.insert("agents", { name: "Someone", role: "qa", status: "idle" });
    const projectId = await ctx.db.insert("projects", {
      name: "P",
      workspacePath: "/tmp/p",
      mainBranch: "main",
      agentIds: [frontend, backend],
    });
    const conversationId = await ctx.db.insert("conversations", { projectId, status: "active", title: "Dashboard", createdAt: Date.now() });
    const taskId = await ctx.db.insert("tasks", {
      projectId,
      title: "Redesign the dashboard",
      command: "make it modern",
      status: "running",
      conversationId,
      assignedAgentIds: [frontend],
      requirements: [{ id: "r1", text: "Responsive layout", source: "llm" }],
      phase: "implementation",
      updatedAt: 5_000,
    });
    return { projectId, conversationId, taskId, frontend, backend, outsider };
  });
  return { t, ...ids };
}

describe("taskBoard.board", () => {
  test("one round trip: column, assignee, progress, changed files and QA evidence", async () => {
    const { t, projectId, taskId, conversationId, frontend } = await seed();
    await t.run(async (ctx) => {
      const other = await ctx.db.insert("tasks", {
        projectId,
        title: "Waiting on an approval",
        command: "ship it",
        status: "needs_approval",
        updatedAt: 6_000,
      });
      // A review pass parked on the user keeps the task out of Running.
      await ctx.db.insert("subtasks", {
        taskId,
        projectId,
        key: "review-1",
        title: "Review the layout",
        description: "",
        kind: "review",
        capability: "review",
        dependencies: [],
        order: 0,
        status: "waiting_approval",
        attempts: 1,
      });
      await ctx.db.insert("subtasks", {
        taskId,
        projectId,
        key: "qa-1",
        title: "QA the dashboard",
        description: "",
        kind: "qa",
        capability: "qa",
        dependencies: ["review-1"],
        order: 1,
        status: "completed",
        attempts: 1,
      });
      await ctx.db.insert("fileChanges", {
        taskId,
        projectId,
        filePath: "src/Dashboard.tsx",
        changeType: "modified",
        diff: "",
      });
      await ctx.db.insert("fileChanges", {
        taskId,
        projectId,
        filePath: "src/Dashboard.tsx",
        changeType: "modified",
        diff: "",
      });
      await ctx.db.insert("fileChanges", {
        taskId,
        projectId,
        filePath: "src/styles/dashboard.css",
        changeType: "new",
        diff: "",
      });
      expect(other).toBeTruthy();
    });

    const board = await t.query(api.taskBoard.board, { projectId });
    const row = board.find((task) => task.id === taskId)!;
    expect(row).toMatchObject({
      title: "Redesign the dashboard",
      description: "make it modern",
      status: "running",
      // A parked review makes it In review, not Running.
      column: "in_review",
      priority: "normal",
      parentTaskId: null,
      thread: { conversationId, taskId },
      error: null,
      blockedReason: null,
    });
    expect(row.assigned).toEqual([
      { id: frontend, name: "Nadia", role: "frontend", avatarParams: null },
    ]);
    expect(row.requirements).toEqual([{ id: "r1", text: "Responsive layout" }]);
    expect(row.progress).toEqual({ done: 1, total: 2, failed: 0, running: 0 });
    // Two rows of one path count as one changed file.
    expect(row.evidence).toEqual({
      changedFiles: 2,
      files: ["src/Dashboard.tsx", "src/styles/dashboard.css"],
      qaTotal: 1,
      qaPassed: 1,
    });

    const waiting = board.find((task) => task.title === "Waiting on an approval")!;
    expect(waiting).toMatchObject({ column: "in_review", priority: "normal", assigned: [] });
  });

  test("a deleted or unreadable project is refused, never an empty board", async () => {
    const { t } = await seed();
    await expect(t.query(api.taskBoard.board, { projectId: "projects:missing" as never })).rejects.toThrow();
  });
});

describe("taskBoard writes", () => {
  test("priority is the user's ordering and it is stored", async () => {
    const { t, taskId } = await seed();
    expect(await t.mutation(api.taskBoard.setPriority, { taskId, priority: "urgent" })).toEqual({
      priority: "urgent",
    });
    expect((await t.run((ctx) => ctx.db.get(taskId)))?.priority).toBe("urgent");
  });

  test("a task can be reassigned to agents of its own team, and only those", async () => {
    const { t, taskId, frontend, backend, outsider } = await seed();
    // Parked: the run has not claimed the work, so a new assignment reaches it.
    await t.run((ctx) => ctx.db.patch(taskId, { status: "paused", pausedBy: "user" }));
    expect(await t.mutation(api.taskBoard.assign, { taskId, agentIds: [backend, backend] })).toEqual({
      agentIds: [backend],
    });
    expect((await t.run((ctx) => ctx.db.get(taskId)))?.assignedAgentIds).toEqual([backend]);
    // Fail closed: an agent outside the project's team is refused.
    await expect(t.mutation(api.taskBoard.assign, { taskId, agentIds: [outsider] })).rejects.toThrow(/team/);
    // Clearing the assignment is allowed.
    await t.mutation(api.taskBoard.assign, { taskId, agentIds: [] });
    expect((await t.run((ctx) => ctx.db.get(taskId)))?.assignedAgentIds).toBeUndefined();
    expect(frontend).toBeTruthy();
  });

  test("a running task cannot be reassigned until it is parked", async () => {
    const { t, taskId, backend } = await seed();
    await expect(t.mutation(api.taskBoard.assign, { taskId, agentIds: [backend] })).rejects.toThrow(
      /cannot be reassigned/
    );
    await t.run((ctx) => ctx.db.patch(taskId, { status: "done" }));
    await expect(t.mutation(api.taskBoard.assign, { taskId, agentIds: [backend] })).rejects.toThrow(/cannot be reassigned/);
  });
});
