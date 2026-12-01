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

test("no key and malformed JSON are ignored", () => {
  assert.deepEqual(loadPersistedQueue(undefined), []);
  const restore = withStorage("not json");
  try {
    assert.deepEqual(loadPersistedQueue("k"), []);
  } finally {
    restore();
  }
});

test("an interrupted sending row returns as queued with the same clientId", () => {
  const restore = withStorage(JSON.stringify([{ id: "row-1", content: "hi", status: "sending" }]));
  try {
    assert.deepEqual(loadPersistedQueue("k"), [{ id: "row-1", content: "hi", status: "queued" }]);
  } finally {
    restore();
  }
});

test("malformed rows are dropped and storage is capped at 50", () => {
  const rows = [
    { id: "x", content: 5, status: "queued" },
    { id: "y", status: "queued" },
    ...Array.from({ length: 60 }, (_, i) => ({ id: `id-${i}`, content: `line ${i}`, status: "queued" })),
  ];
  const restore = withStorage(JSON.stringify(rows));
  try {
    const loaded = loadPersistedQueue("k");
    assert.equal(loaded.length, 50);
    assert.equal(loaded[0].id, "id-0");
    assert.ok(loaded.every((row) => typeof row.content === "string"));
  } finally {
    restore();
  }
});
