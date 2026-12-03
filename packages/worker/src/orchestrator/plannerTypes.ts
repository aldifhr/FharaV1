import type { AgentDefinition, Classification, ExecutionPlan, SharedTaskContext } from "@/types";
import type { GlobalLLMConfig } from "@/llm";
import type { TokenUsageFn } from "@/types/llm";
import type { TaskLlmResolver } from "@/llm/resolver";
import type { LlmConcurrencyGate } from "@/effects/llmCall";
import type { RoutingHint } from "./planningHint";
import type { ExecutionPolicy } from "./policy";
import type { Requirement } from "@/api/functions/lib/requirements";
import type { CtoDecision } from "./ctoDecision";
import type { RoutingAdjustment } from "./planRouting";

export interface PlannerInput {
  command: string;
  classification: Classification;
  agents: AgentDefinition[];
  /** Inert (plan 029): the planner's only model source is the run's own CTO. */
  plannerAgent?: AgentDefinition | null;
  /** Inert, as above. */
  plannerFallbackReason?: string | null;
  policy: ExecutionPolicy;
  feedback?: string;
  /** Explicit per-task LLM config (resolved by the runner); env is the fallback. */
  llmConfig?: GlobalLLMConfig;
  /**
   * Per-agent resolver (Phase 2): when present, the planner agent's own
   * assignment/pool resolution decides its provider + model, with in-task
   * fallback across its chain. Takes precedence over `llmConfig`.
   */
  llmResolver?: TaskLlmResolver;
  onTokenUsage?: TokenUsageFn;
  /**
   * Pre-call budget gate (Phase 5): invoked BEFORE the planner's LLM
   * call. Enforce mode throws BudgetExhaustedError — deliberately NOT
   * swallowed by createPlan's planner-unavailable catch (a budget stop
   * is not planner unavailability, and degrading to the heuristic plan
   * would still be wrong when replans would spend more calls).
   */
  assertBudgetForCall?: () => void;
  /**
   * Task cancellation/deadline signal (Phase 4 hardening): forwarded to
   * the planner's LLM call. When it fires, planning ABORTS by throwing —
   * a cancelled task must never silently degrade to the heuristic plan
   * and keep executing (see createPlan).
   */
  signal?: AbortSignal;
  /** Per-task LLM gate (Phase 4 hardening), forwarded to the planner's call. */
  llmTaskGate?: LlmConcurrencyGate;
  /**
   * Progressive planning (plan 005 Phase 3): the project has a QA/dev URL
   * (resolveQaBaseUrl(project) returned a value). Feeds the auto QA hint
   * in applyPlanningHints. Optional: callers that do not thread project
   * config behave as if the project had no URL.
   */
  hasQaUrl?: boolean;
  /** Plan 015: durable shared instructions from the project record. */
  sharedInstructions?: string;
  /** D4: AGENTS.md chain (root + user-global) and the volatile time line. */
  projectInstructions?: string;
  timeLine?: string;
  /** Real workspace-relative paths (utils/workspaceLayout): allowedPaths are declared against these, not guessed. */
  workspaceLayout?: string[];
  /** R7: ranked repository map (execution/repoMap), already within its character budget. */
  repoMap?: string;
  /**
   * Plan 025: the user's own request (without attached file contexts),
   * the text requirements are extracted from and spans point into.
   * Defaults to `command`.
   */
  request?: string;
  /** Plan 025: requirements already fixed for this task (replans keep their ids). */
  requirements?: Requirement[];
  /** P1a: chat's routing decision (tasks.routingHint), a prior for the plan (orchestrator/planningHint.ts). */
  routingHint?: RoutingHint | null;
  sharedContext?: SharedTaskContext;
}

export interface PlannerResult {
  plan: ExecutionPlan;
  createdBy: "orchestrator" | "fallback";
  notes: string[];
  degradedReason?: string;
  /**
   * Hints dropped because no enabled agent serves their capability
   * (plan.hint_dropped). The runner logs one event per key.
   */
  droppedHintKeys?: string[];
  /**
   * Plan 040: every routing change made to the plan (a helper node dropped,
   * a work node kept but unrouted = BLOCKED at run time, a code_change on a
   * read-only role turned into an analysis). Logged as visible events.
   */
  routingAdjustments?: RoutingAdjustment[];
  /** CTO's own answer-vs-delegate and role decision from this planning call. */
  ctoDecision?: CtoDecision | null;
}
