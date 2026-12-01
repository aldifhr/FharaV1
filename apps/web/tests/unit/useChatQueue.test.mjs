import { test } from "node:test";
import assert from "node:assert/strict";
import { loadPersistedQueue } from "../../components/chat/useChatQueue.ts";

function withStorage(value) {
  const previous = globalThis.window;
  globalThis.window = { localStorage: { getItem: () => value } };
  return () => {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  };
}

test("no key is empty and malformed JSON has a visible error", () => {
  assert.deepEqual(loadPersistedQueue(undefined), { items: [] });
  const restore = withStorage("not json");
  try {
    assert.deepEqual(loadPersistedQueue("k"), {
      items: [],
      error: "The saved project chat queue is unreadable.",
    });
  } finally {
    restore();
  }
});

test("an interrupted sending row returns as queued with the same clientId", () => {
  const restore = withStorage(JSON.stringify([{ id: "row-1", content: "hi", status: "sending" }]));
  try {
    assert.deepEqual(loadPersistedQueue("k").items, [{ id: "row-1", content: "hi", status: "queued" }]);
  } finally {
    restore();
  }
});

test("malformed rows are reported without truncating valid queued messages", () => {
  const rows = [
    { id: "x", content: 5, status: "queued" },
    { id: "y", status: "queued" },
    ...Array.from({ length: 60 }, (_, i) => ({ id: `id-${i}`, content: `line ${i}`, status: "queued" })),
  ];
  const restore = withStorage(JSON.stringify(rows));
  try {
    const loaded = loadPersistedQueue("k");
    assert.equal(loaded.items.length, 60);
    assert.equal(loaded.items[0].id, "id-0");
    assert.ok(loaded.items.every((row) => typeof row.content === "string"));
    assert.ok(loaded.error);
  } finally {
    restore();
  }
});
