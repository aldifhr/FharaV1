/// <reference types="vite/client" />
import { runtimeTest } from "@fhara/runtime/test";
import { describe, expect, test } from "vitest";
import { internal } from "@fhara/runtime/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

async function agent(t: ReturnType<typeof runtimeTest>, role: string, isEnabled = true) {
  return await t.run((ctx) => ctx.db.insert("agents", { name: role.toUpperCase(), role, status: "idle", isEnabled }));
}

async function taskFor(t: ReturnType<typeof runtimeTest>, agentIds: string[]) {
  return await t.run(async (ctx) => {
    const projectId = await ctx.db.insert("projects", { name: "P", workspacePath: "p", agentIds } as never);
    return await ctx.db.insert("tasks", { projectId, title: "T", command: "c", status: "queued" } as never);
  });
}

describe("getRunContext has no planner fallback", () => {
  test("a team without the CTO gets no planner agent and no fallback reason", async () => {
    const t = runtimeTest(schema, modules);
    const fe = await agent(t, "frontend");
    await agent(t, "cto");
    const taskId = await taskFor(t, [fe]);
    const result = await t.query(internal.orchestration.getRunContext, { taskId });
    expect(result!.agents.map((a) => a._id)).toEqual([fe]);
    expect(Object.keys(result!)).not.toContain("plannerAgent");
    expect(Object.keys(result!)).not.toContain("plannerFallbackReason");
  });

  test("a team with an enabled CTO gets no planner fallback fields either", async () => {
    const t = runtimeTest(schema, modules);
    const fe = await agent(t, "frontend");
    const cto = await agent(t, "cto");
    const taskId = await taskFor(t, [fe, cto]);
    const result = await t.query(internal.orchestration.getRunContext, { taskId });
    expect(result!.agents.map((a) => a._id)).toEqual([fe, cto]);
    expect(Object.keys(result!)).not.toContain("plannerAgent");
    expect(Object.keys(result!)).not.toContain("plannerFallbackReason");
  });
});
