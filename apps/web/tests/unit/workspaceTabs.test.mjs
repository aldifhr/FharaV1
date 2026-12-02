// The workspace panel's tabs: opening one, closing one, the panel closing with
// the last tab, and a tab closed there staying closed.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  INITIAL_WORKSPACE_TABS,
  closedWorkspaceTabs,
  openedWorkspaceTabs,
} from "../../lib/workspaceTabs.ts";

test("the panel starts on Files", () => {
  assert.deepEqual(INITIAL_WORKSPACE_TABS.open, ["files"]);
  assert.equal(INITIAL_WORKSPACE_TABS.active, "files");
});

test("opening a tab with no panel open opens that tab alone", () => {
  assert.deepEqual(openedWorkspaceTabs(null, "diff"), { open: ["diff"], active: "diff" });
});

test("opening Diff past Files adds it last and makes it active", () => {
  assert.deepEqual(openedWorkspaceTabs(INITIAL_WORKSPACE_TABS, "diff"), {
    open: ["files", "diff"],
    active: "diff",
  });
});

test("the browser opens beside Files and Diff, in the panel's order", () => {
  assert.deepEqual(openedWorkspaceTabs({ open: ["files", "diff"], active: "diff" }, "browser"), {
    open: ["files", "diff", "browser"],
    active: "browser",
  });
  assert.deepEqual(openedWorkspaceTabs({ open: ["browser"], active: "browser" }, "files"), {
    open: ["files", "browser"],
    active: "files",
  });
});

test("opening a tab that is already open only makes it active", () => {
  assert.deepEqual(openedWorkspaceTabs({ open: ["files", "diff"], active: "diff" }, "files"), {
    open: ["files", "diff"],
    active: "files",
  });
});

test("a tab reopened later still reads in the panel's order", () => {
  assert.deepEqual(openedWorkspaceTabs({ open: ["diff"], active: "diff" }, "files"), {
    open: ["files", "diff"],
    active: "files",
  });
});

test("closing the active tab activates the one that took its place", () => {
  assert.deepEqual(closedWorkspaceTabs({ open: ["files", "diff"], active: "files" }, "files"), {
    open: ["diff"],
    active: "diff",
  });
});

test("closing the last open tab activates the one before it", () => {
  assert.deepEqual(closedWorkspaceTabs({ open: ["files", "diff"], active: "diff" }, "diff"), {
    open: ["files"],
    active: "files",
  });
});

test("closing another tab leaves the active one alone", () => {
  assert.deepEqual(closedWorkspaceTabs({ open: ["files", "diff"], active: "diff" }, "files"), {
    open: ["diff"],
    active: "diff",
  });
});

test("closing the only tab closes the panel", () => {
  assert.equal(closedWorkspaceTabs(INITIAL_WORKSPACE_TABS, "files"), null);
});

test("a tab closed with the panel stays closed when another one opens", () => {
  const closed = closedWorkspaceTabs(INITIAL_WORKSPACE_TABS, "files");
  assert.equal(closed, null);
  assert.deepEqual(openedWorkspaceTabs(closed, "diff"), { open: ["diff"], active: "diff" });
});

test("the task thread opens beside Files and Diff, before the browser", () => {
  assert.deepEqual(openedWorkspaceTabs({ open: ["files", "diff"], active: "diff" }, "task"), {
    open: ["files", "diff", "task"],
    active: "task",
  });
  assert.deepEqual(openedWorkspaceTabs({ open: ["browser"], active: "browser" }, "task"), {
    open: ["task", "browser"],
    active: "task",
  });
});
