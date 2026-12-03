import { test } from "node:test";
import assert from "node:assert/strict";
import { DEPLOYMENT_KEYS, keysToSync } from "./env.mjs";

test("only changed Convex keys are synced", () => {
  const wanted = { GITHUB_WEBHOOK_SECRET: "new", APP_ORIGIN: "", WORKSPACE_ROOT: "./w" };
  const current = { GITHUB_WEBHOOK_SECRET: "old" };
  assert.deepEqual(keysToSync(wanted, current), ["GITHUB_WEBHOOK_SECRET"]);
});

test("worker-only keys never go to Convex", () => {
  assert.equal(DEPLOYMENT_KEYS.includes("WORKSPACE_ROOT"), false);
  assert.equal(DEPLOYMENT_KEYS.includes("GITHUB_CLIENT_SECRET"), false);
  assert.equal(DEPLOYMENT_KEYS.includes("GITHUB_WEBHOOK_SECRET"), true);
});

test("DEPLOYMENT_KEYS come from the generated env manifest", async () => {
  const { createRequire } = await import("node:module");
  const manifest = createRequire(import.meta.url)("../packages/config/env-manifest.json");
  assert.deepEqual(DEPLOYMENT_KEYS, manifest.deploymentEnv);
});
