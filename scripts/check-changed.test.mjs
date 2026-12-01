import { test } from "node:test";
import assert from "node:assert/strict";
import { parseNameStatus, scopeOf, selectChecks, touchesModuleGraph } from "./guards/changed-checks.mjs";

test("scopeOf maps a path to the workspace that owns it", () => {
  assert.equal(scopeOf("apps/api/functions/tasks.ts"), "api");
  assert.equal(scopeOf("packages/worker/src/tools/sandbox.ts"), "worker");
  assert.equal(scopeOf("apps/web/lib/taskStatus.ts"), "web");
  assert.equal(scopeOf("packages/contracts/src/model.ts"), "contracts");
  assert.equal(scopeOf("packages/shared/src/terminalOutput.ts"), "contracts");
  assert.equal(scopeOf("packages/provider-opencode/src/server.ts"), "contracts");
  assert.equal(scopeOf("scripts/code-budget.mjs"), "tooling");
  assert.equal(scopeOf("knip.json"), "tooling");
  assert.equal(scopeOf("docs/worktree-isolation.md"), "other");
});

test("selectChecks: a worker edit typechecks and tests the worker, nothing else", () => {
  assert.deepEqual(selectChecks({ changed: ["packages/worker/src/tools/sandbox.ts"] }).checks, [
    "guards",
    "lint",
    "workerTypecheck",
    "workerTest",
  ]);
});

test("selectChecks: a shared contract folds the per-workspace typechecks into one root run", () => {
  const { checks } = selectChecks({
    changed: ["packages/contracts/src/model.ts", "apps/web/lib/taskStatus.ts"],
  });
  assert.deepEqual(checks, ["guards", "lint", "typecheckAll", "apiTest", "workerTest", "webTest"]);
});

test("selectChecks: a doc change only runs the tree-wide guards", () => {
  const { checks } = selectChecks({ changed: ["docs/worktree-isolation.md"] });
  assert.deepEqual(checks, ["guards", "lint"]);
});

test("selectChecks: a new module or a dependency edit needs knip", () => {
  assert.deepEqual(
    selectChecks({
      changed: ["packages/worker/src/tools/newThing.ts"],
      added: ["packages/worker/src/tools/newThing.ts"],
    }).checks,
    ["guards", "lint", "knip", "workerTypecheck", "workerTest"],
  );
  assert.deepEqual(selectChecks({ changed: ["apps/web/package.json"] }).checks, [
    "guards",
    "lint",
    "knip",
    "webTypecheck",
    "webTest",
  ]);
});

test("selectChecks notes the checks it cannot decide for you", () => {
  assert.equal(selectChecks({ changed: ["apps/web/app/page.tsx"] }).notes.length, 1);
  assert.equal(selectChecks({ changed: ["docs/worktree-isolation.md"] }).notes.length, 0);
});

test("touchesModuleGraph ignores an edit that only changes a body", () => {
  assert.equal(touchesModuleGraph({ changed: ["packages/worker/src/tools/sandbox.ts"] }), false);
  assert.equal(touchesModuleGraph({ removed: ["packages/worker/src/tools/sandbox.ts"] }), true);
});

test("parseNameStatus: modified, added, removed, renamed", () => {
  const parsed = parseNameStatus("M\tsrc/a.ts\nA\tsrc/b.ts\nD\tsrc/c.ts\nR096\tsrc/old.ts\tsrc/new.ts\n");
  assert.deepEqual(parsed.changed, ["src/a.ts", "src/b.ts", "src/c.ts", "src/new.ts"]);
  assert.deepEqual(parsed.added, ["src/b.ts"]);
  assert.deepEqual(parsed.removed, ["src/c.ts"]);
  assert.deepEqual(parsed.renamed, ["src/new.ts"]);
});
