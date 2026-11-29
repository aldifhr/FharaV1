import type { BlockedKind } from "@/types";

/**
 * Plan 004: the outcomes a BLOCKED evaluation maps to, and which block kind
 * takes which. Pure and dependency-free, so `decision.ts` and
 * `decisionApply.ts` can both use it without importing each other.
 *
 * Both outcomes halt scheduling. Only `policy:budget` is the budget-exhausted
 * path; before this split every block claimed it, so an unowned severe finding
 * or a missing agent was shown as a budget stop that never happened. A block
 * with no kind keeps the pre-plan-004 meaning, so an unlabelled caller changes
 * nothing silently.
 */

export const BLOCKED_OUTCOMES = ["policy:budget", "policy:blocked"] as const;

export type BlockedOutcome = (typeof BLOCKED_OUTCOMES)[number];

/** True for a decision that stops scheduling because an evaluation blocked. */
export function isBlockedOutcome(expectedOutcome: string | undefined): expectedOutcome is BlockedOutcome {
  return (
    typeof expectedOutcome === "string" &&
    (BLOCKED_OUTCOMES as readonly string[]).includes(expectedOutcome)
  );
}

/** The outcome one BLOCKED verdict maps to. Only `budget` takes the budget path. */
export function outcomeForBlockedKind(kind: BlockedKind | undefined): BlockedOutcome {
  return kind === undefined || kind === "budget" ? "policy:budget" : "policy:blocked";
}
