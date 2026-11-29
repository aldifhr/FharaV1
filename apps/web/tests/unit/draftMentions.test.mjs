import { test } from "node:test";
import assert from "node:assert/strict";
import { mentionedIdsInText } from "../../components/chat/useDraftMentions.ts";

const agents = [
  { _id: "qa", name: "Quinn", role: "qa" },
  { _id: "frontend", name: "Eir", role: "frontend" },
];

test("a deleted mention drops its picked recipient", () => {
  assert.deepEqual(mentionedIdsInText("@QA tolong cek", agents, ["qa"]), ["qa"]);
  assert.deepEqual(mentionedIdsInText("tolong cek", agents, ["qa"]), []);
});

test("switching role keeps only the recipient still in the draft", () => {
  assert.deepEqual(mentionedIdsInText("@Frontend tolong ubah UI", agents, ["qa", "frontend"]), ["frontend"]);
});

test("a picked agent can also be mentioned by name", () => {
  assert.deepEqual(mentionedIdsInText("@Eir tolong ubah UI", agents, ["frontend"]), ["frontend"]);
});
