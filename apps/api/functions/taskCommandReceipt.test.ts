/// <reference types="vite/client" />
import { runtimeTest } from "@fhara/runtime/test";
import { describe, expect, test } from "vitest";
import { api, internal } from "@fhara/runtime/api";
import schema from "./schema";

/**
 * Plan 022: a task command carries a durable receipt (tasks.idempotencyKey), so
 * a retried dispatch returns the task it already created instead of planning a
 * second one. The receipt is scoped to its project and lives on the task row, so
 * deleting the task lets the same command run again.
 */

const modules = import.meta.glob("./**/*.ts");

describe("task command receipts", () => {
  test("the same key returns the task it already created, and writes one row", async () => {
    const t = runtimeTest(schema, modules);
    const projectId = await t.run((ctx) => ctx.db.insert("projects", { name: "P", workspacePath: "/tmp/p" }));
    const first = await t.mutation(api.tasks.createFromCommand, { projectId, command: "buat index.html", idempotencyKey: "chat:m1" });
    const second = await t.mutation(api.tasks.createFromCommand, { projectId, command: "buat index.html", idempotencyKey: "chat:m1" });
    expect(second).toBe(first);
    const tasks = await t.run((ctx) => ctx.db.query("tasks").collect());
    expect(tasks).toHaveLength(1);
    expect(tasks[0]!.idempotencyKey).toBe("chat:m1");
  });

  test("two different keys create two tasks in the same project", async () => {
    const t = runtimeTest(schema, modules);
    const projectId = await t.run((ctx) => ctx.db.insert("projects", { name: "P", workspacePath: "/tmp/p" }));
    const a = await t.mutation(api.tasks.createFromCommand, { projectId, command: "buat index.html", idempotencyKey: "chat:m1" });
    const b = await t.mutation(api.tasks.createFromCommand, { projectId, command: "buat index.html", idempotencyKey: "chat:m2" });
    expect(b).not.toBe(a);
    const tasks = await t.run((ctx) => ctx.db.query("tasks").collect());
    expect(tasks).toHaveLength(2);
  });

  test("a key used in another project never hands back that project's task", async () => {
    const t = runtimeTest(schema, modules);
    const one = await t.run((ctx) => ctx.db.insert("projects", { name: "one", workspacePath: "/tmp/one" }));
    const two = await t.run((ctx) => ctx.db.insert("projects", { name: "two", workspacePath: "/tmp/two" }));
    const first = await t.mutation(api.tasks.createFromCommand, { projectId: one, command: "buat index.html", idempotencyKey: "chat:m1" });
    const other = await t.mutation(api.tasks.createFromCommand, { projectId: two, command: "buat index.html", idempotencyKey: "chat:m1" });
    expect(other).not.toBe(first);
    const tasks = await t.run((ctx) => ctx.db.query("tasks").collect());
    expect(tasks.map((row) => row.projectId).sort()).toEqual([one, two].sort());
  });

  test("without a key every dispatch creates its own task", async () => {
    const t = runtimeTest(schema, modules);
    const projectId = await t.run((ctx) => ctx.db.insert("projects", { name: "P", workspacePath: "/tmp/p" }));
    const a = await t.mutation(api.tasks.createFromCommand, { projectId, command: "buat index.html" });
    const b = await t.mutation(api.tasks.createFromCommand, { projectId, command: "buat index.html" });
    expect(b).not.toBe(a);
    const tasks = await t.run((ctx) => ctx.db.query("tasks").collect());
    expect(tasks).toHaveLength(2);
    expect(tasks.every((row) => row.idempotencyKey === undefined)).toBe(true);
  });
});


describe("delegation receipts", () => {
  async function task(t: ReturnType<typeof runtimeTest>) {
    return await t.run(async (ctx) => {
      const projectId = await ctx.db.insert("projects", { name: "P", workspacePath: "/tmp/p" });
      const taskId = await ctx.db.insert("tasks", { projectId, title: "T", command: "x", status: "running" });
      return { projectId, taskId };
    });
  }

  test("the same key records one delegation and one event", async () => {
    const t = runtimeTest(schema, modules);
    const { projectId, taskId } = await task(t);
    const input = { taskId, projectId, decision: "APPROVE" as const, reason: "backend owns it", idempotencyKey: "delegation:t1:v1:implement" };
    const first = await t.mutation(internal.orchestration.recordDelegation, input);
    const second = await t.mutation(internal.orchestration.recordDelegation, input);
    expect(second).toBe(first);
    const rows = await t.run((ctx) => ctx.db.query("delegations").collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]!.idempotencyKey).toBe("delegation:t1:v1:implement");
    const events = await t.run((ctx) => ctx.db.query("taskEvents").collect());
    expect(events.filter((event) => event.type === "orchestrator.delegation")).toHaveLength(1);
  });

  test("a new plan version records a second delegation", async () => {
    const t = runtimeTest(schema, modules);
    const { projectId, taskId } = await task(t);
    const one = await t.mutation(internal.orchestration.recordDelegation, { taskId, projectId, decision: "APPROVE", idempotencyKey: "delegation:t1:v1:implement" });
    const two = await t.mutation(internal.orchestration.recordDelegation, { taskId, projectId, decision: "APPROVE", idempotencyKey: "delegation:t1:v2:implement" });
    expect(two).not.toBe(one);
    const rows = await t.run((ctx) => ctx.db.query("delegations").collect());
    expect(rows).toHaveLength(2);
  });

  test("without a key every delegation is recorded, as before", async () => {
    const t = runtimeTest(schema, modules);
    const { projectId, taskId } = await task(t);
    const one = await t.mutation(internal.orchestration.recordDelegation, { taskId, projectId, decision: "APPROVE" });
    const two = await t.mutation(internal.orchestration.recordDelegation, { taskId, projectId, decision: "APPROVE" });
    expect(two).not.toBe(one);
    const rows = await t.run((ctx) => ctx.db.query("delegations").collect());
    expect(rows).toHaveLength(2);
  });
});
