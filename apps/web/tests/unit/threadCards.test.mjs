import { test } from "node:test";
import assert from "node:assert/strict";
import { CARD_KINDS, CARD_PLACEMENT, cardListedInTimeline, cardRendererFor } from "../../lib/threadCards.ts";

/** Every kind `messages.card.kind` accepts (schema.ts), renderer or not. */
const STORED_KINDS = [
  "assignment",
  "push",
  "qa",
  "verification",
  "changes",
  "plan",
  "side_effect",
  "options",
];

test("the placement table covers every card kind the backend stores", () => {
  assert.deepEqual([...CARD_KINDS].sort(), [...STORED_KINDS].sort());
});

test("every card kind draws in the task thread", () => {
  for (const kind of CARD_KINDS) {
    const placement = CARD_PLACEMENT[kind];
    assert.ok(placement.renderer, `${kind} has no renderer, so its message row is empty`);
    assert.equal(cardRendererFor(kind, "task-thread"), placement.renderer, `${kind} is not drawn in the task thread`);
  }
});

test("every kind except QA and verification draws in the chat thread", () => {
  for (const kind of CARD_KINDS) {
    if (kind === "qa" || kind === "verification") continue;
    assert.equal(cardListedInTimeline(kind), true, `${kind} is skipped by the chat timeline`);
    assert.equal(cardRendererFor(kind, "thread"), CARD_PLACEMENT[kind].renderer, `${kind} is not drawn in the chat thread`);
  }
});

test("the options review card (show_options) draws in the chat thread", () => {
  // Regression: optionReviews.create stores a message with content "" and an
  // "options" card. ChatCard had no case for it and MessageList kept the row,
  // so the thread showed an empty agent row and the agent waited for a pick
  // nobody could make.
  assert.equal(cardRendererFor("options", "thread"), "options");
  assert.equal(cardListedInTimeline("options"), true);
});

test("QA and verification stay in the task thread", () => {
  for (const kind of ["qa", "verification"]) {
    assert.equal(cardListedInTimeline(kind), false);
    assert.equal(cardRendererFor(kind, "thread"), null);
    assert.equal(cardRendererFor(kind, "personal-chat"), null);
    assert.equal(cardRendererFor(kind, "task-thread"), kind);
  }
});

test("a card kind from a newer backend draws nothing and keeps its row", () => {
  // `role_choice` is reserved in schema.ts and nothing posts it yet.
  assert.equal(cardRendererFor("role_choice", "thread"), null);
  assert.equal(cardListedInTimeline("role_choice"), true);
});

test("a message without a card is listed and draws nothing", () => {
  assert.equal(cardListedInTimeline(undefined), true);
  assert.equal(cardRendererFor(undefined, "thread"), null);
});

test("the surface defaults to the chat thread", () => {
  assert.equal(cardRendererFor("assignment"), "assignment");
  assert.equal(cardRendererFor("verification"), null);
});
