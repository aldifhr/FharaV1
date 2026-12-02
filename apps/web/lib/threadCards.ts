/**
 * Where every chat card (`messages.card`) shows up. One table for
 * `components/chat/cards/ChatCard.tsx` (the component that draws a kind) and
 * `components/chat/MessageList.tsx` (whether the chat thread lists the
 * message at all): a kind added to `CardKind` fails typecheck here until it
 * has a placement, and `tests/unit/threadCards.test.mjs` walks every kind.
 *
 * A stored kind with no renderer is the bug this table exists to catch: the
 * message keeps its row (it carries a card), and nothing draws inside it, so
 * the thread shows an empty agent row.
 */
import type { CardKind } from "../../api/functions/cardTypes";

/** Surfaces a card can be drawn on; `thread` is the default. */
export type CardSurfaceName = "thread" | "task-thread" | "personal-chat";

/** The card components that exist under `components/chat/cards`. */
export type CardRenderer =
  | "assignment"
  | "verification"
  | "qa"
  | "push"
  | "changes"
  | "plan"
  | "side_effect"
  | "options";

export interface CardPlacement {
  /** The component that draws this kind; null only while a kind has no card yet. */
  renderer: CardRenderer | null;
  /** Surfaces on which that renderer draws it. */
  surfaces: readonly CardSurfaceName[];
  /** Whether the chat timeline lists the message at all (false: skipped, no empty row). */
  timeline: boolean;
}

const EVERY_THREAD: readonly CardSurfaceName[] = ["thread", "task-thread", "personal-chat"];
const TASK_THREAD_ONLY: readonly CardSurfaceName[] = ["task-thread"];

export const CARD_PLACEMENT: Record<CardKind, CardPlacement> = {
  assignment: { renderer: "assignment", surfaces: EVERY_THREAD, timeline: true },
  push: { renderer: "push", surfaces: EVERY_THREAD, timeline: true },
  changes: { renderer: "changes", surfaces: EVERY_THREAD, timeline: true },
  plan: { renderer: "plan", surfaces: EVERY_THREAD, timeline: true },
  side_effect: { renderer: "side_effect", surfaces: EVERY_THREAD, timeline: true },
  options: { renderer: "options", surfaces: EVERY_THREAD, timeline: true },
  // Verification and QA output belongs to the task thread: the chat thread
  // shows the task card, the QaPanel events and the approvals instead.
  verification: { renderer: "verification", surfaces: TASK_THREAD_ONLY, timeline: false },
  qa: { renderer: "qa", surfaces: TASK_THREAD_ONLY, timeline: false },
};

export const CARD_KINDS = Object.keys(CARD_PLACEMENT) as CardKind[];

function placementOf(kind: string | null | undefined): CardPlacement | null {
  return kind && Object.prototype.hasOwnProperty.call(CARD_PLACEMENT, kind)
    ? CARD_PLACEMENT[kind as CardKind]
    : null;
}

/** The renderer ChatCard draws for this kind on this surface, or null for nothing. */
export function cardRendererFor(kind: string | null | undefined, surface?: string | null): CardRenderer | null {
  const placement = placementOf(kind);
  if (!placement || !placement.renderer) return null;
  const name = (surface ?? "thread") as CardSurfaceName;
  return placement.surfaces.includes(name) ? placement.renderer : null;
}

/**
 * Whether the chat timeline lists the card's message. An unknown kind (a card
 * from a newer backend) is listed: its reply text still shows and ChatCard
 * draws nothing for the card itself.
 */
export function cardListedInTimeline(kind: string | null | undefined): boolean {
  const placement = placementOf(kind);
  return placement ? placement.timeline : true;
}
