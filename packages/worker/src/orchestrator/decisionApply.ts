import { CAPABILITY, type PlanSubtask, type SubtaskKind } from "@/types";
import { normalizeCapability } from "./capabilities";
import { isBlockedOutcome } from "./blockedOutcome";
import type { DecisionContext, DecisionTask, OrchestratorDecision } from "./decision";

/**
 * Applying a validated decision, split out of `decision.ts` (plan 004: that
 * file is at its 800-line budget). Pure: `applyDecision` turns a decision into
 * the outcome the runner must perform and fills node keys through the injected
 * `uniqueKey`.
 */

/**
 * The discriminated outcome of applying a validated decision (plan 013
 * step 3): every decision has exactly one of these shapes. `nodes` carries
 * the dynamic subtasks to persist and schedule; `replan` asks the runner
 * for a bounded re-plan with the decision's reasoning as feedback;
 * `complete` ends scheduling and finalizes with `expectedOutcome`; `halt`
 * is a BLOCKED evaluation — scheduling stops, and `budget` says whether the
 * budget is what stopped it (plan 004: only `policy:budget` ends on the
 * budget.exhausted path); `ask_user` pauses the task in `waiting_input`.
 */
export type AppliedDecision =
  | { kind: "nodes"; nodes: PlanSubtask[] }
  | { kind: "replan"; reason: string }
  | { kind: "complete"; expectedOutcome?: string }
  | { kind: "halt"; reason: string; budget: boolean }
  | { kind: "ask_user"; question: string; options?: string[] }
  | { kind: "call_agent"; capability: string; reasoning: string };

/**
 * Pure applier: turn a validated decision into what the runner must do.
 * Keys are filled here via the injected `uniqueKey`.
 */
export function applyDecision(
  ctx: DecisionContext,
  decision: OrchestratorDecision,
  uniqueKey: (base: string) => string
): AppliedDecision {
  const order = ctx.plan.subtasks.length;
  const toNode = (task: DecisionTask, index: number): PlanSubtask => {
    // No fix-owner guess here: a decision node runs the capability the decision
    // named. `pickFixOwner` with no findings always returns undefined
    // (ownership.ts), so the old `implementer?.capability` term was dead.
    const capability = task.capability ?? decision.target?.capability ?? CAPABILITY.GENERAL;
    const key = task.key && task.key.trim().length > 0 ? task.key : uniqueKey(`decision_${decision.action}`);
    return {
      key,
      title: task.title || `Decision ${decision.action}`,
      description: task.description || decision.reasoning,
      kind: task.kind,
      capability,
      dependencies: decision.dependencies ?? (index === 0 && ctx.completedKeys.size > 0 ? [lastCompleted(ctx)] : []),
      order: order + index,
    };
  };

  switch (decision.action) {
    case "execute":
    case "delegate": {
      const task = decision.task
        ? { ...decision.task, capability: decision.task.capability ?? decision.target?.capability }
        : decision.target?.capability
          ? {
              key: "",
              title: decision.action === "delegate" ? "Delegated work" : "Execute",
              description: decision.reasoning,
              kind: kindForCapability(decision.target.capability),
              capability: decision.target.capability,
            }
          : undefined;
      if (!task) return { kind: "nodes", nodes: [] };
      return { kind: "nodes", nodes: [toNode(task, 0)] };
    }
    case "parallel": {
      const tasks = decision.tasks ?? (decision.task ? [decision.task] : []);
      return { kind: "nodes", nodes: tasks.map((task, index) => toNode(task, index)) };
    }
    case "replan":
      return { kind: "replan", reason: decision.reasoning };
    case "complete":
      // A BLOCKED evaluation is a halt, not a completion: the runner stops
      // scheduling there. `policy:budget` is the budget-exhausted path; a
      // non-budget block reports its own outcome and event (plan 004).
      if (isBlockedOutcome(decision.expectedOutcome)) {
        return {
          kind: "halt",
          reason: decision.reasoning,
          budget: decision.expectedOutcome === "policy:budget",
        };
      }
      return { kind: "complete", expectedOutcome: decision.expectedOutcome };
    case "ask_user":
      // Recorded no-op until step 4 wires the question into `waiting_input`.
      return { kind: "ask_user", question: decision.question ?? decision.reasoning, options: decision.options };
    case "call_agent": {
      const capability = decision.target?.capability ?? decision.task?.capability ?? CAPABILITY.GENERAL;
      return { kind: "call_agent", capability, reasoning: decision.reasoning };
    }
    default:
      return { kind: "nodes", nodes: [] };
  }
}

function lastCompleted(ctx: DecisionContext): string {
  return [...ctx.completedKeys].at(-1) ?? "";
}

/**
 * Map a capability to the subtask kind that executes it. Shared by the
 * decision engine's node building and the runner's dynamic nodes.
 */
export function kindForCapability(capability: string): SubtaskKind {
  switch (normalizeCapability(capability)) {
    case CAPABILITY.BROWSER_TESTING:
      return "qa";
    case CAPABILITY.CODE_REVIEW:
      return "review";
    case CAPABILITY.FRONTEND:
    case CAPABILITY.BACKEND:
    case CAPABILITY.GITHUB:
      return "code_change";
    case CAPABILITY.SECURITY:
      return "audit";
    case CAPABILITY.RESEARCH:
      return "research";
    case CAPABILITY.SHELL_EXECUTION:
      return "shell";
    default:
      return "analysis";
  }
}
