/** One node of an execution plan and the vocabulary around it. */
import type { AcceptanceGate } from "@/api/functions/lib/subtaskContract";

export type {
  AcceptanceGate,
  Escalation,
  EscalationKind,
  GateResult,
  AcceptanceStatus,
} from "@/api/functions/lib/subtaskContract";

export type SubtaskKind =
  | "analysis"
  | "code_change"
  | "review"
  | "qa"
  | "research"
  | "audit"
  | "shell";

export interface PlanSubtask {
  key: string;
  title: string;
  description: string;
  kind: SubtaskKind;
  capability: string;
  dependencies: string[];
  order: number;
  allowedPaths?: string[];
  origin?: "planned" | "dynamic";
  /** Review/QA round (1-based). UI composes "Review (round N)" from this, title stays stable. */
  reviewRound?: number;
  /**
   * Plan 022 contract (scope = allowedPaths). Optional for back-compat:
   * plans that predate it get gates derived from the kind by the validator.
   */
  objective?: string;
  constraints?: string[];
  deliverable?: string;
  acceptance?: AcceptanceGate[];
  /**
   * Replan Reasoning: why the planner added / changed this node in a
   * replan. Read by the replan diff, then stripped before the plan is
   * persisted (it lives on the plan version's `replan` record instead).
   */
  replanReasoning?: string;
  /** Plan 025: ids of the task requirements this subtask serves. */
  requirementIds?: string[];
  /** Bounded browser checks that directly prove linked requirements. */
  qaAssertions?: Array<{
    requirementId: string;
    /** Exact user-visible text (visibleText operator). */
    visibleText?: string;
    /** CSS selector for an element-count assertion (selector operator). */
    selector?: string;
    /** Minimum matching visible elements; defaults to 1 for a selector. */
    minCount?: number;
    /** Installed package name (packageInstalled operator, read-only). */
    packageName?: string;
  }>;
}

/** Why a subtask was added after planning (persisted as its origin). */
export type DynamicSubtaskOrigin = "delegation" | "fix" | "review_fix";
