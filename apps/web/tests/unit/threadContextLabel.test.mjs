import { test } from "node:test";
import assert from "node:assert/strict";
import { CONTEXT_FULL_PERCENT, contextLabel } from "../../lib/threadContextLabel.ts";

/** The gauge a thread row shows: 0–100% of its 1M-token context window. */
const usage = (tokens, percent, maxTokens = 1_000_000) => ({ tokens, percent, maxTokens });

test("a thread with nothing measured shows no gauge", () => {
  assert.equal(contextLabel(undefined), null);
  assert.equal(contextLabel(null), null);
  assert.equal(contextLabel(usage(0, 0)), null);
  assert.equal(contextLabel({ tokens: Number.NaN, percent: 10, maxTokens: 1_000_000 }), null);
});

test("the gauge reads as a percent, with the tokens in its tooltip", () => {
  assert.deepEqual(contextLabel(usage(120_000, 12)), {
    text: "12%",
    title: "Context: 120,000 of 1,000,000 tokens (12%)",
    full: false,
  });
  assert.equal(contextLabel(usage(1_400, 0)).text, "0%");
});

test("a thread at the compaction point reads in the full tone", () => {
  assert.equal(CONTEXT_FULL_PERCENT, 90);
  assert.equal(contextLabel(usage(650_000, 65)).full, false);
  assert.equal(contextLabel(usage(900_000, 90)).full, true);
  assert.equal(contextLabel(usage(1_400_000, 140)).text, "100%");
  assert.equal(contextLabel(usage(1_400_000, 140)).full, true);
});
