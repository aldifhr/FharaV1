import { test } from "node:test";
import assert from "node:assert/strict";
import { qaUrlFromEvents, resolvePreviewUrl } from "../../lib/previewUrl.ts";

const check = (label, status, details) => ({ type: "task.check", payload: { label, status, details } });

test("project QA URL wins over every other source", () => {
  assert.deepEqual(
    resolvePreviewUrl({
      qaUrl: "http://127.0.0.1:4444",
      devUrl: "http://127.0.0.1:3000",
      events: [check("application reachable", "passed", "http://127.0.0.1:61889")],
    }),
    { url: "http://127.0.0.1:4444", source: "qa" }
  );
});

test("the URL QA actually reached is used when no project QA URL exists", () => {
  const result = resolvePreviewUrl({
    devUrl: "http://127.0.0.1:3000",
    events: [
      check("application reachable", "passed", "http://127.0.0.1:61000"),
      check("structural check", "passed", "Page body visible"),
      check("application reachable", "passed", "http://127.0.0.1:61889"),
    ],
  });
  assert.deepEqual(result, { url: "http://127.0.0.1:61889", source: "task" });
});

test("failed or unrelated checks are never preview URLs", () => {
  assert.equal(
    qaUrlFromEvents([
      check("application reachable", "failed", "http://127.0.0.1:61000"),
      check("build", "passed", "http://127.0.0.1:62000"),
      { type: "task.check", payload: { label: "application reachable", status: "passed", details: "javascript:alert(1)" } },
    ]),
    null
  );
});

test("no hardcoded port: an unconfigured project has no preview URL", () => {
  assert.deepEqual(resolvePreviewUrl({ events: [] }), { url: null, source: null });
  assert.deepEqual(resolvePreviewUrl({ devUrl: "not a url", events: [] }), { url: null, source: null });
});

test("project dev URL is the last valid fallback", () => {
  assert.deepEqual(
    resolvePreviewUrl({ devUrl: "http://localhost:5173", events: [] }),
    { url: "http://localhost:5173", source: "dev" }
  );
});
