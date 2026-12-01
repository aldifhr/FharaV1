/// <reference types="vite/client" />
import { runtimeTest } from "@fhara/runtime/test";
import { describe, expect, test } from "vitest";
import { api } from "@fhara/runtime/api";
import schema from "./schema";
import { FIXED_TEAM_SEED_ORDER } from "./lib/roles";

const modules = import.meta.glob("./**/*.ts");

describe("projects.create", () => {
  test("a new project gets the full fixed roster without a manual team step", async () => {
    const t = runtimeTest(schema, modules);
    const projectId = await t.mutation(api.projects.create, {
      name: "Auto team",
      workspacePath: "/tmp/auto-team",
    });
    const project = await t.run((ctx) => ctx.db.get(projectId));
    expect(project?.agentIds).toHaveLength(FIXED_TEAM_SEED_ORDER.length);

    const agents = await t.run((ctx) => ctx.db.query("agents").collect());
    const roles = agents.map((agent) => agent.role);
    for (const role of FIXED_TEAM_SEED_ORDER) expect(roles).toContain(role);
  });
});

test("plan 052: per-project cleanup settings round-trip and clamp", async () => {
  const t = runtimeTest(schema, modules);
  const projectId = await t.mutation(api.projects.create, { name: "Cleanup", workspacePath: "/tmp/cleanup" });
  await t.mutation(api.projects.setWorktreeCleanup, { projectId, mode: "custom", retentionHours: 900 });
  const project = await t.run((ctx) => ctx.db.get(projectId));
  expect(project?.worktreeCleanupMode).toBe("custom");
  expect(project?.worktreeRetentionHours).toBe(720);
  await t.mutation(api.projects.setWorktreeCleanup, { projectId, mode: "off" });
  expect((await t.run((ctx) => ctx.db.get(projectId)))?.worktreeCleanupMode).toBe("off");
});
