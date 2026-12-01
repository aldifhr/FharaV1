import test from "node:test";
import assert from "node:assert/strict";

import { taskCreationAttempt } from "../../components/taskCreationAttempt.ts";

test("task creation reuses a key for a retry and rotates it for a new request", () => {
  const previousCrypto = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  let nextKey = 0;
  Object.defineProperty(globalThis, "crypto", {
    configurable: true,
    value: { randomUUID: () => `key-${++nextKey}` },
  });
  try {
    const first = taskCreationAttempt(null, "project-1", "redesign navbar");
    const retry = taskCreationAttempt(first, "project-1", "redesign navbar");
    const changedCommand = taskCreationAttempt(retry, "project-1", "redesign sidebar");
    const changedProject = taskCreationAttempt(changedCommand, "project-2", "redesign sidebar");

    assert.equal(first.idempotencyKey, "key-1");
    assert.equal(retry.idempotencyKey, first.idempotencyKey);
    assert.equal(changedCommand.idempotencyKey, "key-2");
    assert.equal(changedProject.idempotencyKey, "key-3");
  } finally {
    if (previousCrypto) Object.defineProperty(globalThis, "crypto", previousCrypto);
    else delete globalThis.crypto;
  }
});
