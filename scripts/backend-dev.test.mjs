import { test } from "node:test";
import assert from "node:assert/strict";
import { isWatchedTsFile } from "../packages/runtime/scripts/dev.mjs";

test("backend dev watcher tracks source files but not generated or test files", () => {
  assert.equal(isWatchedTsFile("agents.ts"), true);
  assert.equal(isWatchedTsFile("intent.ts"), true);
  assert.equal(isWatchedTsFile("agents.test.ts"), false);
  assert.equal(isWatchedTsFile("generatedDataModel.ts"), false);
  assert.equal(isWatchedTsFile("notes.md"), false);
});
