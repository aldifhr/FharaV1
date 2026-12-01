import test from "node:test";
import assert from "node:assert/strict";

import { appendQueuedMessage, loadPersistedQueue } from "../../components/chat/useChatQueue.ts";

function withWindow(value, callback) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value });
  try {
    callback();
  } finally {
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else delete globalThis.window;
  }
}

test("queue refuses a 51st unsent message without changing existing rows", () => {
  const rows = Array.from({ length: 50 }, (_, index) => ({
    id: `row-${index}`,
    content: `message-${index}`,
    status: "queued",
  }));
  const rejected = appendQueuedMessage(rows, "new message", "row-new");

  assert.equal(rejected.accepted, false);
  assert.strictEqual(rejected.items, rows);
  assert.equal(rows.length, 50);
});

test("sent rows do not count toward the unsent queue limit", () => {
  const rows = Array.from({ length: 50 }, (_, index) => ({
    id: `row-${index}`,
    content: `message-${index}`,
    status: index === 0 ? "sent" : "queued",
  }));
  const accepted = appendQueuedMessage(rows, "new message", "row-new");

  assert.equal(accepted.accepted, true);
  assert.equal(accepted.items.length, 51);
  assert.equal(accepted.items.filter((row) => row.status !== "sent").length, 50);
});

test("persisted queues over the former storage limit are restored without dropping rows", () => {
  const rows = Array.from({ length: 53 }, (_, index) => ({
    id: `row-${index}`,
    content: `message-${index}`,
    status: index === 0 ? "sending" : "queued",
  }));
  withWindow({ localStorage: { getItem: () => JSON.stringify(rows) } }, () => {
    const restored = loadPersistedQueue("project-queue");
    assert.equal(restored.items.length, 53);
    assert.equal(restored.items[0].status, "queued");
    assert.equal(restored.error, undefined);
  });
});

test("unreadable persisted queue data returns a user-visible error", () => {
  withWindow({ localStorage: { getItem: () => "not-json" } }, () => {
    const restored = loadPersistedQueue("project-queue");
    assert.deepEqual(restored.items, []);
    assert.equal(restored.error, "The saved project chat queue is unreadable.");
  });
});
