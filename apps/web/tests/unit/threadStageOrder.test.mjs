import { test } from "node:test";
import assert from "node:assert/strict";
import { qaRowsLast } from "../../lib/threadStageOrder.ts";

const row = (speaker, qa = false, showSpeaker = true) => ({ speaker, qa, showSpeaker });
const shape = (rows) => rows.map((entry) => `${entry.speaker}${entry.qa ? "+qa" : ""}`);

test("QA rows read after every implementation row, in their own order", () => {
  const rows = [
    row("agent:frontend"),
    row("agent:qa", true),
    row("user"),
    row("agent:frontend"),
    row("agent:qa", true),
  ];
  assert.deepEqual(shape(qaRowsLast(rows)), [
    "agent:frontend",
    "user",
    "agent:frontend",
    "agent:qa+qa",
    "agent:qa+qa",
  ]);
});

test("a moved run starts with its speaker", () => {
  const rows = [row("agent:frontend"), row("agent:qa", true), row("agent:qa", true), row("agent:frontend")];
  assert.deepEqual(qaRowsLast(rows).map((entry) => entry.showSpeaker), [true, false, true, false]);
});

test("a thread without QA rows keeps its rows and their speaker runs", () => {
  const rows = [
    row("user"),
    row("agent:frontend", false, false),
    row("agent:frontend", false, false),
    row("agent:backend"),
  ];
  const ordered = qaRowsLast(rows);
  assert.deepEqual(shape(ordered), shape(rows));
  assert.deepEqual(ordered.map((entry) => entry.showSpeaker), [true, true, false, true]);
});

test("rows already in stage order are returned as they are", () => {
  const rows = [row("agent:frontend"), row("agent:qa", true)];
  const ordered = qaRowsLast(rows);
  assert.deepEqual(ordered, rows);
  assert.equal(ordered[0], rows[0]);
});
