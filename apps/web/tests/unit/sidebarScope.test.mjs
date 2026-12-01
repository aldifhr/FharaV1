import { test } from "node:test";
import assert from "node:assert/strict";
import { sidebarScope } from "../../lib/sidebarScope.ts";

test("overview with no project filter is one combined view", () => {
  assert.deepEqual(sidebarScope({ pathname: "/" }), { scope: "overview", projectId: undefined });
  assert.deepEqual(sidebarScope({ pathname: "/inbox" }), { scope: "overview", projectId: undefined });
});

test("a project query narrows any non-workspace page to that project", () => {
  assert.deepEqual(sidebarScope({ pathname: "/", queryProjectId: "p1" }), { scope: "overview", projectId: "p1" });
  assert.deepEqual(sidebarScope({ pathname: "/inbox", queryProjectId: "p2", projectId: "older" }), {
    scope: "overview",
    projectId: "p2",
  });
});

test("a workspace route is project scope and ignores a stale query filter", () => {
  assert.deepEqual(sidebarScope({ pathname: "/project/p3", projectId: "p3", queryProjectId: "p1" }), {
    scope: "project",
    projectId: "p3",
  });
  assert.deepEqual(sidebarScope({ pathname: "/workspace/p4/chat", projectId: "p4" }), {
    scope: "project",
    projectId: "p4",
  });
});
