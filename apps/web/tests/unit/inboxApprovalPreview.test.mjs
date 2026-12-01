import { test } from "node:test";
import assert from "node:assert/strict";
import {
  approvalFilePaths,
  approvalHasSecretFinding,
  approvalMetricLabel,
  newestApprovalFileChanges,
} from "../../lib/inboxApprovalPreview.ts";

test("approval paths accept only strings from an object payload", () => {
  assert.deepEqual(approvalFilePaths({ filePaths: ["src/a.ts", 4, "src/b.ts"] }), ["src/a.ts", "src/b.ts"]);
  assert.deepEqual(approvalFilePaths(null), []);
});

test("preview picks the newest change per approved path and sorts paths", () => {
  const old = { _creationTime: 1, filePath: "b.ts", changeType: "modified", diff: "old" };
  const rows = [
    old,
    { _creationTime: 2, filePath: "b.ts", changeType: "modified", diff: "new" },
    { _creationTime: 3, filePath: "a.ts", changeType: "new", diff: "added" },
    { _creationTime: 4, filePath: "outside.ts", changeType: "new", diff: "ignored" },
  ];
  assert.deepEqual(newestApprovalFileChanges(rows, ["a.ts", "b.ts"]).map((row) => [row.filePath, row.diff]), [
    ["a.ts", "added"],
    ["b.ts", "new"],
  ]);
});

test("risk and metrics stay explicit instead of implying a pass", () => {
  assert.equal(approvalHasSecretFinding({ flags: ["secret_detected"] }), true);
  assert.equal(approvalHasSecretFinding({ flags: [] }), false);
  assert.equal(approvalMetricLabel(undefined), "Not reported");
  assert.equal(approvalMetricLabel("not run"), "Not run");
  assert.equal(approvalMetricLabel("passed"), "Passed");
});
