// The workspace panel's Diff tab: the marks, words, order and summary behind it.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  changeMark,
  changeWord,
  changesSummary,
  diffTypeFor,
  relativeWorkspacePath,
  sortChanges,
  statusOfCode,
} from "../../lib/workspaceDiff.ts";

test("git's two-letter status becomes the word the panel shows", () => {
  assert.equal(statusOfCode(" M"), "modified");
  assert.equal(statusOfCode("M "), "modified");
  assert.equal(statusOfCode("A "), "added");
  assert.equal(statusOfCode("D "), "deleted");
  assert.equal(statusOfCode("R "), "renamed");
  assert.equal(statusOfCode("C "), "added");
  assert.equal(statusOfCode("??"), "untracked");
  assert.equal(statusOfCode("UU"), "conflicted");
  assert.equal(statusOfCode(" U"), "conflicted");
  assert.equal(statusOfCode("  "), "changed");
});

test("a request path is made relative, and an unusable one comes back empty", () => {
  assert.equal(relativeWorkspacePath("  src/App.tsx "), "src/App.tsx");
  assert.equal(relativeWorkspacePath("/src/App.tsx"), "src/App.tsx");
  assert.equal(relativeWorkspacePath("\\\\src\\\\App.tsx"), "src\\\\App.tsx");
  assert.equal(relativeWorkspacePath("   "), "");
  assert.equal(relativeWorkspacePath("a\0b"), "");
});

test("each change gets a one-letter mark, an unknown word falling back to ·", () => {
  assert.equal(changeMark("modified"), "M");
  assert.equal(changeMark("added"), "A");
  assert.equal(changeMark("deleted"), "D");
  assert.equal(changeMark("renamed"), "R");
  assert.equal(changeMark("untracked"), "U");
  assert.equal(changeMark("conflicted"), "!");
  assert.equal(changeMark("something-else"), "·");
});

test("a new file reads as new and a conflict as a conflict", () => {
  assert.equal(changeWord("untracked"), "new");
  assert.equal(changeWord("added"), "new");
  assert.equal(changeWord("conflicted"), "conflict");
  assert.equal(changeWord("deleted"), "deleted");
  assert.equal(changeWord("something-else"), "changed");
});

test("DiffCard shows an untracked file as new and a conflict as a modification", () => {
  assert.equal(diffTypeFor("added"), "new");
  assert.equal(diffTypeFor("untracked"), "new");
  assert.equal(diffTypeFor("deleted"), "deleted");
  assert.equal(diffTypeFor("conflicted"), "modified");
  assert.equal(diffTypeFor("modified"), "modified");
});

test("the changed files come back in path order, the input left alone", () => {
  const input = [{ path: "src/b.ts" }, { path: "a.ts" }, { path: "src/a.ts" }];
  assert.deepEqual(sortChanges(input).map((file) => file.path), ["a.ts", "src/a.ts", "src/b.ts"]);
  assert.equal(input[0].path, "src/b.ts");
});

test("the header counts files and names the empty case", () => {
  assert.equal(changesSummary(0), "No changes against the last commit");
  assert.equal(changesSummary(1), "1 changed file");
  assert.equal(changesSummary(4), "4 changed files");
});
