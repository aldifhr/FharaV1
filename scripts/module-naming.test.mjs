import { test } from "node:test";
import assert from "node:assert/strict";
import { compareToBaseline, measureTree, segmentsOf, stemOf, vagueSegments } from "./guards/naming.mjs";

test("vagueSegments: a vague folder or file name, and nothing else", () => {
  assert.deepEqual(vagueSegments("packages/worker/src/utils/json.ts"), ["utils"]);
  assert.deepEqual(vagueSegments("apps/web/lib/utils.ts"), ["utils"]);
  assert.deepEqual(vagueSegments("packages/worker/src/tools/sandbox.ts"), []);
  assert.deepEqual(vagueSegments("packages/worker/src/helpers/common/run.ts"), ["helpers", "common"]);
  assert.deepEqual(vagueSegments("apps/api/functions/lib/contextSnapshot.ts"), []);
});

test("vagueSegments: a file called utils counts, a domain name that merely starts like one does not", () => {
  assert.deepEqual(vagueSegments("packages/worker/src/utils.ts"), ["utils"]);
  assert.deepEqual(vagueSegments("packages/worker/src/utilityRouting.ts"), []);
  assert.deepEqual(vagueSegments("packages/worker/src/commonality.ts"), []);
});

test("stemOf cuts at the first dot", () => {
  assert.equal(stemOf("utils.ts"), "utils");
  assert.equal(stemOf("helpers.d.mts"), "helpers");
  assert.equal(stemOf("utils"), "utils");
  assert.equal(segmentsOf("/a/b/").join(","), "a,b");
});

test("measureTree keeps only the files with a vague segment", () => {
  assert.deepEqual(measureTree(["a/utils/x.ts", "a/b/x.ts", "misc.ts"]), {
    "a/utils/x.ts": ["utils"],
    "misc.ts": ["misc"],
  });
});

test("compareToBaseline: a new file in a baselined dumping ground is new", () => {
  const found = measureTree(["src/utils/known.ts", "src/utils/added.ts"]);
  assert.deepEqual(compareToBaseline(found, ["src/utils/known.ts"]), {
    added: ["src/utils/added.ts"],
    removed: [],
  });
});

test("compareToBaseline: a renamed-out or split dumping ground is only stale", () => {
  const found = measureTree(["src/terminalLabels.ts"]);
  assert.deepEqual(compareToBaseline(found, ["src/utils/terminalLabels.ts"]), {
    added: [],
    removed: ["src/utils/terminalLabels.ts"],
  });
});
