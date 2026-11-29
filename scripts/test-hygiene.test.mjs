import { test } from "node:test";
import assert from "node:assert/strict";
import { compareCounts, countFindings, countImprovements } from "./check-test-hygiene.mjs";
import { isPlaywrightFile, isTestFile, testDirectives } from "./guards/testHygiene.mjs";

const rules = (text, file = "src/a.test.ts") => testDirectives(text, file).map(({ line, rule, reasoned }) => ({ line, rule, reasoned }));

test("a focused test is always a finding, reasoned or not", () => {
  assert.deepEqual(rules(`// quarantine: #12\nit.only("x", () => {});`), [{ line: 2, rule: "only", reasoned: false }]);
});

test("an unconditional skip or todo needs a quarantine line", () => {
  assert.deepEqual(rules(`it.skip("x", () => {});`), [{ line: 1, rule: "skip", reasoned: false }]);
  assert.deepEqual(rules(`it.todo("x");`), [{ line: 1, rule: "todo", reasoned: false }]);
  assert.deepEqual(rules(`// quarantine: #77 flaky on cold cache\nit.skip("x", () => {});`), [{ line: 2, rule: "skip", reasoned: true }]);
  assert.deepEqual(rules(`describe("d", () => {\n  // quarantine: #77\n  it.todo("x");\n});`), [{ line: 3, rule: "todo", reasoned: true }]);
});

test("skipIf is a platform guard, not a skip", () => {
  assert.deepEqual(rules(`describe.skipIf(process.platform === "win32")("d", () => {});`), []);
  assert.deepEqual(rules(`it.skipIf(!bin)("x", () => {});`), []);
});

test("a Playwright conditional skip is allowed, an unconditional one is not", () => {
  assert.deepEqual(rules(`test.skip(!STRESS, "needs FHARA_STRESS=1");`, "apps/web/tests/e2e/a.spec.ts"), []);
  assert.deepEqual(rules(`test.skip();`, "apps/web/tests/e2e/a.spec.ts"), [{ line: 1, rule: "skip", reasoned: false }]);
});

test("a per-test timeout needs a slow reason", () => {
  assert.deepEqual(rules(`it("x", async () => {}, 30_000);`), [{ line: 1, rule: "timeout", reasoned: false }]);
  assert.deepEqual(rules(`// slow: real PTY spawn\nit("x", async () => {}, 30_000);`), [{ line: 2, rule: "timeout", reasoned: true }]);
  assert.deepEqual(rules(`it.each([1])("x %s", () => {});`), []);
});

test("a directive inside a string literal is data, not a directive", () => {
  assert.deepEqual(rules(`expect(detect("it.skip('a'); fit('b');")).toEqual({ skip: 1 });`), []);
  assert.deepEqual(rules(`expect(strip("test.only('x')")).toBe("test('x')");`), []);
});

test("test files are Vitest suites and Playwright specs", () => {
  assert.equal(isTestFile("packages/worker/tests/a.test.ts"), true);
  assert.equal(isTestFile("apps/web/tests/e2e/a.spec.ts"), true);
  assert.equal(isTestFile("packages/worker/src/services/runner/state.ts"), false);
  assert.equal(isPlaywrightFile("apps/web/tests/e2e/a.spec.ts"), true);
  assert.equal(isPlaywrightFile("packages/worker/tests/a.test.ts"), false);
});

test("counts are per file per rule, and only a higher count is a problem", () => {
  const findings = [
    { file: "a.test.ts", rule: "skip", line: 1 },
    { file: "a.test.ts", rule: "skip", line: 9 },
    { file: "b.test.ts", rule: "timeout", line: 3 },
  ];
  assert.deepEqual(countFindings(findings), { "a.test.ts": { skip: 2 }, "b.test.ts": { timeout: 1 } });
  assert.deepEqual(compareCounts(countFindings(findings), { "a.test.ts": { skip: 2 }, "b.test.ts": { timeout: 1 } }), []);
  assert.deepEqual(compareCounts(countFindings(findings), { "a.test.ts": { skip: 1 } }), [
    { file: "a.test.ts", rule: "skip", count: 2, allowed: 1 },
    { file: "b.test.ts", rule: "timeout", count: 1, allowed: 0 },
  ]);
  assert.deepEqual(compareCounts({ "a.test.ts": { only: 1 } }, { "a.test.ts": { only: 5 } }), [
    { file: "a.test.ts", rule: "only", count: 1, allowed: 5 },
  ]);
});

test("a baseline above the tree is stale, not silent", () => {
  const found = { "a.test.ts": { skip: 1 } };
  assert.deepEqual(countImprovements(found, { "a.test.ts": { skip: 2 }, "b.test.ts": { timeout: 1 } }), [
    { file: "a.test.ts", rule: "skip", count: 1, allowed: 2 },
    { file: "b.test.ts", rule: "timeout", count: 0, allowed: 1 },
  ]);
  assert.deepEqual(countImprovements(found, {}), []);
});
