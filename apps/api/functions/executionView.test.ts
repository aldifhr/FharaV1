/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";
import type { Id } from "./_generated/dataModel";

const modules = import.meta.glob("./**/*.ts");

type Test = Awaited<ReturnType<typeof setup>>["t"];
type IdentityTest = ReturnType<Test["withIdentity"]>;

async function liveView(t: Test | IdentityTest, taskId: Id<"tasks">) {
  const live = await t.query(api.executionView.liveSteps, { taskId });
  if (!live) throw new Error("expected the task's live execution view");
  return live;
}


async function setup() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const projectId = await ctx.db.insert("projects", { name: "P", workspacePath: "/tmp/p", mainBranch: "main" });
    const taskId = await ctx.db.insert("tasks", {
      projectId,
      title: "create vite react apps for DemoApp",
      command: "do it",
      status: "running",
      workerId: "w1",
      leaseExpiresAt: Date.now() + 60_000,
    });
    const base = {
      taskId,
      projectId,
      title: "S",
      description: "",
      kind: "code_change" as const,
      capability: "code-change",
      dependencies: [],
      attempts: 0,
    };
    const agentId = await ctx.db.insert("agents", { name: "Frontend Developer", role: "frontend", status: "idle" });
    await ctx.db.insert("subtasks", { ...base, key: "ui", order: 0, status: "completed", startedAt: 10, completedAt: 20 });
    await ctx.db.insert("subtasks", {
      ...base,
      key: "api",
      order: 1,
      status: "running",
      assignedAgentId: agentId,
      activity: "Running npx create-vite",
      activityAt: 200,
      startedAt: 100,
    });
    let sequence = 0;
    const event = async (type: string, payload: unknown, at: number, forTask = taskId) => {
      sequence += 1;
      return await ctx.db.insert("taskEvents", { taskId: forTask, projectId, type, payload, createdAt: at, sequence });
    };
    // A finished step, noise the block must drop, and the newest two steps.
    await event("task.check", { label: "verify:typecheck", status: "passed" }, 30);
    await event("task.stage", { stage: "implementing" }, 40);
    await event("native.tool", { tool: "read", title: "Reading vite.config.ts", status: "completed" }, 50);
    await event("orchestrator.decision", { action: "continue", reasoning: "the scan is not done yet" }, 60);
    // Another task's event must never show up here.
    const otherTask = await ctx.db.insert("tasks", {
      projectId,
      title: "other",
      command: "x",
      status: "running",
      workerId: "w1",
      leaseExpiresAt: Date.now() + 60_000,
    });
    await event("native.tool", { tool: "bash", target: "rm -rf build", status: "completed" }, 70, otherTask);
    return { projectId, taskId, agentId };
  });
  return { t, ...ids };
}

describe("executionView.liveSteps", () => {
  test("the running node, the plan's progress and its newest steps", async () => {
    const { t, taskId, agentId } = await setup();
    const live = await liveView(t, taskId);
    expect(live.progress).toEqual({ done: 1, total: 2 });
    expect(live.active).toEqual([
      {
        key: "api",
        title: "S",
        agentId,
        status: "running",
        activity: "Running npx create-vite",
        activityAt: 200,
        startedAt: 100,
      },
    ]);
    // Oldest first, only the types the block shows, no other task's events.
    expect(live.events.map((e: any) => [e.type, e.at])).toEqual([
      ["task.check", 30],
      ["native.tool", 50],
      ["orchestrator.decision", 60],
    ]);
    expect(live.events[0].payload).toEqual({ label: "verify:typecheck", status: "passed" });
    expect(live.events[2].payload).toEqual({ action: "continue", reasoning: "the scan is not done yet" });
  });

  test("a finished task has nothing running, and a deleted one reads null", async () => {
    const { t, taskId } = await setup();
    await t.run(async (ctx) => {
      await ctx.db.patch(taskId, { status: "done" });
      const rows = await ctx.db.query("subtasks").collect();
      for (const row of rows) await ctx.db.patch(row._id, { status: "completed" });
    });
    const live = await liveView(t, taskId);
    expect(live.active).toEqual([]);
    expect(live.progress).toEqual({ done: 2, total: 2 });
    await t.run(async (ctx) => ctx.db.delete(taskId));
    expect(await t.query(api.executionView.liveSteps, { taskId })).toBeNull();
  });

  test("the read is gated by project visibility", async () => {
    const { t, taskId, projectId } = await setup();
    await t.run(async (ctx) => ctx.db.patch(projectId, { ownerId: "owner-1" }));
    await expect(t.query(api.executionView.liveSteps, { taskId })).rejects.toThrow();
    const owner = t.withIdentity({ subject: "owner-1" });
    expect((await liveView(owner, taskId)).active).toHaveLength(1);
  });

  test("a long run keeps the newest steps, bounded", async () => {
    const { t, taskId } = await setup();
    await t.run(async (ctx) => {
      for (let index = 0; index < 60; index += 1) {
        await ctx.db.insert("taskEvents", {
          taskId,
          projectId: (await ctx.db.get(taskId))!.projectId,
          type: "native.tool",
          payload: { tool: "read", target: `file-${index}`, status: "completed" },
          createdAt: 1_000 + index,
          sequence: 100 + index,
        });
      }
    });
    const live = await liveView(t, taskId);
    expect(live.events.length).toBe(24);
    expect(live.events[live.events.length - 1].payload).toMatchObject({ target: "file-59" });
  });
});
