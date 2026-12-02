import { test } from "node:test";
import assert from "node:assert/strict";
import { sidebarScope, sidebarThreadsProject } from "../../lib/sidebarScope.ts";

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
  assert.deepEqual(sidebarScope({ pathname: "/workspace/p4", projectId: "p4" }), {
    scope: "project",
    projectId: "p4",
  });
});


test("the threads column follows the scoped project on every page", () => {
  // Leaving the workspace for the inbox keeps the project's threads in the column.
  const inbox = sidebarScope({ pathname: "/inbox", queryProjectId: "p2" });
  assert.equal(sidebarThreadsProject({ scopedProjectId: inbox.projectId, workspaceList: false }), "p2");
  // The workspace passes its own list: the column must not render a second one.
  assert.equal(sidebarThreadsProject({ scopedProjectId: "p3", workspaceList: true }), undefined);
  // The combined Overview has no project, so it lists none.
  const overview = sidebarScope({ pathname: "/" });
  assert.equal(sidebarThreadsProject({ scopedProjectId: overview.projectId, workspaceList: false }), undefined);
});
