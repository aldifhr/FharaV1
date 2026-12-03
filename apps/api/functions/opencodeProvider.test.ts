/// <reference types="vite/client" />
/**
 * Plan 038: OpenCode as a provider in Settings → LLM & Models — the row,
 * the carry-over of the plan 035 switch, detection/test through the worker
 * catalog, the pool split (run context only), and model-id validation.
 */
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const TOKEN = "svc-token-opencode-provider";

beforeEach(() => {
  process.env.FHARA_SERVICE_TOKEN = TOKEN;
});
afterEach(() => {
  delete process.env.FHARA_SERVICE_TOKEN;
});

async function seedTask(t: ReturnType<typeof convexTest>) {
  const projectId = await t.run((ctx) => ctx.db.insert("projects", { name: "P", workspacePath: "p" }));
  return await t.run((ctx) => ctx.db.insert("tasks", { projectId, title: "t", command: "c", status: "queued" }));
}

async function seedHttp(t: ReturnType<typeof convexTest>) {
  return await t.mutation(api.llmProviders.create, {
    token: TOKEN,
    name: "HTTP",
    provider: "openai-compatible",
    model: "x",
    baseUrl: "https://http.example/v1",
  });
}

describe("OpenCode provider row", () => {
  test("status before anything: not configured, worker offline, not checked", async () => {
    const t = convexTest(schema, modules);
    const status = await t.query(api.opencodeProvider.status, {});
    expect(status).toMatchObject({ configured: false, enabled: false, workerOnline: false, installed: null, test: null });
  });

  test("setEnabled creates one row, toggles it, and is token-gated", async () => {
    const t = convexTest(schema, modules);
    await expect(t.mutation(api.opencodeProvider.setEnabled, { token: "wrong", enabled: true })).rejects.toThrow();
    const first = await t.mutation(api.opencodeProvider.setEnabled, { token: TOKEN, enabled: true });
    const again = await t.mutation(api.opencodeProvider.setEnabled, { token: TOKEN, enabled: false });
    expect(again.providerId).toBe(first.providerId);
    const rows = await t.run((ctx) => ctx.db.query("llmProviders").collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ provider: "opencode", isEnabled: false, baseUrl: "" });
    expect((await t.query(api.opencodeProvider.status, {})).enabled).toBe(false);
  });

  test("an HTTP create cannot make a second OpenCode row", async () => {
    const t = convexTest(schema, modules);
    await expect(
      t.mutation(api.llmProviders.create, {
        token: TOKEN, name: "X", provider: "opencode", model: "", baseUrl: "",
      })
    ).rejects.toThrow(/OpenCode/);
  });

  test("OpenCode models must be provider/model ids and take list positions", async () => {
    const t = convexTest(schema, modules);
    await seedHttp(t);
    const { providerId } = await t.mutation(api.opencodeProvider.setEnabled, { token: TOKEN, enabled: true });
    await expect(
      t.mutation(api.llmModels.create, { token: TOKEN, providerId: providerId as never, modelId: "nope" })
    ).rejects.toThrow(/provider\/model/);
    await t.mutation(api.llmModels.create, { token: TOKEN, providerId: providerId as never, modelId: "opencode/a" });
    const list = await t.query(api.llmModels.list, {});
    expect(list.map((m) => m.modelId)).toEqual(["x", "opencode/a"]);
  });
});

describe("backward compatibility with the plan 035 switch", () => {
  test("enabling carries an 'OpenCode CLI + model' setting over as the first entry", async () => {
    const t = convexTest(schema, modules);
    await seedHttp(t);
    await t.mutation(api.opencodeSettings.set, { runtime: "opencode", model: "opencode/beam-free" });
    const result = await t.mutation(api.opencodeProvider.setEnabled, { token: TOKEN, enabled: true });
    expect(result.carriedOver).toBe("opencode/beam-free");
    const list = await t.query(api.llmModels.list, {});
    expect(list.map((m) => m.modelId)).toEqual(["opencode/beam-free", "x"]);
  });

  test("an explicit runtime choice survives an OpenCode provider row", async () => {
    const t = convexTest(schema, modules);
    const taskId = await seedTask(t);
    await t.mutation(api.opencodeSettings.set, { runtime: "opencode", model: "opencode/beam-free" });
    let context = await t.query(internal.orchestration.getRunContext, { taskId });
    expect(context?.opencodeRuntime).toBe("opencode");

    await t.mutation(api.opencodeProvider.setEnabled, { token: TOKEN, enabled: true });
    context = await t.query(internal.orchestration.getRunContext, { taskId });
    expect(context?.opencodeRuntime).toBe("opencode");
    expect(context?.opencodeModel).toBe("opencode/beam-free");
    expect((await t.query(api.opencodeSettings.get, {})).viaModelList).toBe(true);
  });
});

describe("the pool split", () => {
  test("the run context carries the OpenCode row; chat and the internal pool do not", async () => {
    const t = convexTest(schema, modules);
    const taskId = await seedTask(t);
    await seedHttp(t);
    const { providerId } = await t.mutation(api.opencodeProvider.setEnabled, { token: TOKEN, enabled: true });
    await t.mutation(api.llmModels.create, { token: TOKEN, providerId: providerId as never, modelId: "opencode/a" });

    const context = await t.query(internal.orchestration.getRunContext, { taskId });
    expect(context?.llmProviders.map((p) => p.provider).sort()).toEqual(["openai-compatible", "opencode"]);
    const pool = await t.query(internal.llmProviders.getForProject, {});
    expect(pool.map((p) => p.provider)).toEqual(["openai-compatible"]);
  });

  test("a disabled OpenCode row is not in the run context (the worker skips it)", async () => {
    const t = convexTest(schema, modules);
    const taskId = await seedTask(t);
    await t.mutation(api.opencodeProvider.setEnabled, { token: TOKEN, enabled: false });
    const context = await t.query(internal.orchestration.getRunContext, { taskId });
    expect(context?.llmProviders.some((p) => p.provider === "opencode")).toBe(false);
  });
});

describe("detection and Test through the worker catalog", () => {
  test("a report with detection shows in status; Test is requested, served and read back", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.opencodeModels.report, {
      workerId: "w1",
      models: ["opencode/a"],
      available: true,
      installed: true,
      version: "1.19.5",
      path: "/usr/local/bin/opencode",
    });
    let status = await t.query(api.opencodeProvider.status, {});
    expect(status).toMatchObject({ installed: true, version: "1.19.5", path: "/usr/local/bin/opencode", pendingTest: false });

    await t.mutation(api.opencodeModels.requestTest, { model: "opencode/a" });
    const state = await t.query(internal.opencodeModels.state, { workerId: "w1" });
    expect(state.testRequestedAt).toBeGreaterThan(0);
    expect(state.testModel).toBe("opencode/a");
    expect((await t.query(api.opencodeProvider.status, {})).pendingTest).toBe(true);

    const requestedAt = await t.run(async (ctx) => {
      const row = await ctx.db
        .query("opencodeModelCatalog")
        .withIndex("by_worker_id", (q) => q.eq("workerId", "w1"))
        .unique();
      if (!row) return 0;
      await ctx.db.patch(row._id, { testRequestedAt: row.testRequestedAt! - 1 });
      return row.testRequestedAt! - 1;
    });
    expect(requestedAt).toBeGreaterThan(0);

    await t.mutation(internal.opencodeModels.reportTest, { workerId: "w1", ok: true, latencyMs: 4306, model: "opencode/a" });
    status = await t.query(api.opencodeProvider.status, {});
    expect(status.pendingTest).toBe(false);
    expect(status.test).toMatchObject({ ok: true, latencyMs: 4306, model: "opencode/a" });
    expect((await t.query(internal.opencodeModels.state, { workerId: "w1" })).testRequestedAt).toBe(0);
  });

  test("a missing CLI reads as not installed", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.opencodeModels.report, {
      workerId: "w1", models: [], available: false, installed: false, error: '"opencode" was not found on PATH',
    });
    const status = await t.query(api.opencodeProvider.status, {});
    expect(status).toMatchObject({ installed: false, error: '"opencode" was not found on PATH' });
  });
});

describe("plan 066: the sibling CLI rows (codex, claude-code)", () => {
  test("setEnabled creates one row per CLI with its own name; status reports it", async () => {
    const t = convexTest(schema, modules);
    await expect(
      t.mutation(api.opencodeProvider.setEnabled, { token: TOKEN, enabled: true, cli: "nope" })
    ).rejects.toThrow();
    const codex = await t.mutation(api.opencodeProvider.setEnabled, { token: TOKEN, enabled: true, cli: "codex" });
    const claude = await t.mutation(api.opencodeProvider.setEnabled, { token: TOKEN, enabled: true, cli: "claude-code" });
    const again = await t.mutation(api.opencodeProvider.setEnabled, { token: TOKEN, enabled: false, cli: "codex" });
    expect(again.providerId).toBe(codex.providerId);
    expect(claude.providerId).not.toBe(codex.providerId);
    const rows = await t.run((ctx) => ctx.db.query("llmProviders").collect());
    expect(rows.find((r) => r.provider === "codex")).toMatchObject({ name: "Codex", presetId: "codex", baseUrl: "" });
    expect(rows.find((r) => r.provider === "claude-code")).toMatchObject({ name: "Claude Code" });
    expect(await t.query(api.opencodeProvider.cliRow, { cli: "codex" })).toMatchObject({
      configured: true,
      enabled: false,
      providerId: codex.providerId,
    });
    expect(await t.query(api.opencodeProvider.status, { cli: "codex" })).toMatchObject({
      configured: true,
      enabled: false,
      installed: null,
      test: null,
    });
  });

  test("codex/claude-code models take bare ids, and no CLI row reaches the chat pool", async () => {
    const t = convexTest(schema, modules);
    const codex = await t.mutation(api.opencodeProvider.setEnabled, { token: TOKEN, enabled: true, cli: "codex" });
    await t.mutation(api.llmModels.create, { token: TOKEN, providerId: codex.providerId as any, modelId: "faray" });
    // OpenCode's provider/model rule does not apply to the other CLIs.
    const opencode = await t.mutation(api.opencodeProvider.setEnabled, { token: TOKEN, enabled: true });
    await expect(
      t.mutation(api.llmModels.create, { token: TOKEN, providerId: opencode.providerId as any, modelId: "faray" })
    ).rejects.toThrow(/provider\/model/);
    const pool = await t.query(internal.llmProviders.getForProject, {});
    expect(pool.some((p) => p.provider === "codex" || p.provider === "claude-code")).toBe(false);
    const runContextTaskId = await seedTask(t);
    const context = await t.query(internal.orchestration.getRunContext, { taskId: runContextTaskId });
    expect(context?.llmProviders.some((p) => p.provider === "codex")).toBe(false);
  });
});
