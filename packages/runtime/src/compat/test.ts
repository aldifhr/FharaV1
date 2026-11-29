import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { openLocalDatabase } from "../db";
import { registerModules } from "../runtime/registry";
import { LocalExecutor, functionPath } from "../runtime/executor";
import { matchHttpRoute, registeredHttpRoutes } from "./server";

let ready: Promise<void> | null = null;

/**
 * Modules from `import.meta.glob` (the test's own module map) into registry
 * paths: "./lib/chat/startTask.ts" → "lib/chat/startTask", so a function
 * reference from the generated client ("tasks:createFromCommand") finds the
 * source. Loaded lazily because the glob hands back loaders.
 */
async function loadSourceModules(modules: Record<string, unknown>): Promise<Record<string, unknown>> {
  // Test files are in the same glob: loading one runs its `describe`, which the
  // runtime rejects outside the collector. Only function modules are registered.
  // `crons.ts` registers cron jobs through the deployed runtime, which the local
  // executor does not provide, so it is not imported here (the bundle excludes
  // it for the same reason).
  const sources = Object.entries(modules).filter(
    ([key]) => !key.endsWith(".test.ts") && key !== "./crons.ts"
  );
  const loaded = await Promise.all(
    sources.map(async ([key, value]) => {
      try {
        const namespace = typeof value === "function" ? await (value as () => Promise<unknown>)() : value;
        const name = key.replace(/^\.\//, "").replace(/\.tsx?$/, "");
        return [name, namespace] as const;
      } catch (error) {
        console.warn(`[runtimeTest] module ${key} could not be loaded: ${error instanceof Error ? error.message : error}`);
        return null;
      }
    })
  );
  return Object.fromEntries(loaded.filter((entry): entry is readonly [string, unknown] => entry !== null));
}

/**
 * Register the functions under test. The test's own source modules win, so a
 * `vi.mock("./lib/chat/llm")` reaches the code under test (plan 020); without
 * them — a test that passes no module map — the prebuilt bundle is used.
 */
async function ensureRegistered(modules?: Record<string, unknown>): Promise<void> {
  if (!ready) {
    ready = (async () => {
      if (modules && Object.keys(modules).length > 0) {
        registerModules(await loadSourceModules(modules));
        return;
      }
      const bundled = await import("../../dist/functions.mjs");
      registerModules(bundled.modules as Record<string, unknown>);
    })();
  }
  await ready;
}

export function runtimeTest(_schema: unknown, modules?: Record<string, unknown>): any {
  const file = path.join(os.tmpdir(), `fhara-test-${randomUUID()}.db`);
  let db = openLocalDatabase(file);
  let executor = new LocalExecutor(db);

  const api = {
    query: async (reference: unknown, args: Record<string, unknown> = {}) => {
      await ensureRegistered(modules);
      return executor.execute(functionPath(reference), args);
    },
    mutation: async (reference: unknown, args: Record<string, unknown> = {}) => {
      await ensureRegistered(modules);
      return executor.execute(functionPath(reference), args);
    },
    action: async (reference: unknown, args: Record<string, unknown> = {}) => {
      await ensureRegistered(modules);
      return executor.execute(functionPath(reference), args);
    },
    run: async (callback: (ctx: any) => any) => {
      await ensureRegistered(modules);
      return callback(executor.context("internalMutation"));
    },
    finishAllScheduledFunctions: async () => {
      await executor.runDueJobs();
    },
    finishInProgressScheduledFunctions: async () => {
      await executor.runDueJobs();
    },
    /**
     * One request through the routes the sources registered (`http.ts`), so a
     * webhook handler runs the way the deployed runtime reaches it. No route
     * answers 404, as the deployed runtime's unmatched path does.
     */
    fetch: async (pathname: string, init: RequestInit = {}) => {
      await ensureRegistered(modules);
      const url = new URL(pathname, "http://127.0.0.1:8787");
      const method = (init.method ?? "GET").toUpperCase();
      const route = matchHttpRoute(registeredHttpRoutes(), method, url.pathname);
      if (!route) {
        return new Response(JSON.stringify({ error: "not found" }), {
          status: 404,
          headers: { "content-type": "application/json" },
        });
      }
      const request = new Request(url.toString(), {
        method,
        headers: init.headers,
        ...(init.body === undefined || init.body === null ? {} : { body: init.body }),
      });
      return await executor.runHttp(route.handler, request);
    },
    withIdentity: (identity: { subject: string }) => {
      const call = (method: "query" | "mutation" | "action") => async (
        reference: unknown,
        args: Record<string, unknown> = {}
      ) => {
        await ensureRegistered(modules);
        return executor.execute(functionPath(reference), args, identity);
      };
      return {
        query: call("query"),
        mutation: call("mutation"),
        action: call("action"),
        run: api.run,
        finishAllScheduledFunctions: api.finishAllScheduledFunctions,
        finishInProgressScheduledFunctions: api.finishInProgressScheduledFunctions,
      };
    },
    cleanup: () => {
      db.close();
      try {
        fs.rmSync(file, { force: true });
      } catch {
        // a temp file may already be gone
      }
    },
    restart: () => {
      db.close();
      db = openLocalDatabase(file);
      executor = new LocalExecutor(db);
    },
  };
  return api;
}
