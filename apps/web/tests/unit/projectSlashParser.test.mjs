import test from "node:test";
import assert from "node:assert/strict";

import { collapseWhitespace, parseProjectSlash } from "../../components/chat/projectSlashParser.ts";

test("project slash parser accepts exact commands and trims their arguments", () => {
  assert.deepEqual(parseProjectSlash("  /TASK \t redesign the navbar  "), {
    command: "task",
    rest: "redesign the navbar",
  });
  assert.deepEqual(parseProjectSlash("/goal"), { command: "goal", rest: "" });
  assert.deepEqual(parseProjectSlash("/taskforce redesign"), { command: "taskforce", rest: "redesign" });
  assert.equal(parseProjectSlash("/"), null);
  assert.equal(parseProjectSlash("redesign the navbar"), null);
});

test("project slash titles collapse arbitrary whitespace without changing command text", () => {
  assert.equal(collapseWhitespace("  save\tthis\nas   a title "), "save this as a title");
});
