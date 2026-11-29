import { splitMultiConcernNodes } from "./concernSplit";
import { createProviderForAgent, type GlobalLLMConfig } from "@/llm";
import { withSnapshotScope } from "@/llm/snapshots";
import {
  runLlmCallWithFallback,
  usageMetaFor,
  type FallbackHandle,
  type LlmConcurrencyGate,
} from "@/effects/llmCall";
import type { TokenUsageFn } from "@/types/llm";
import { providerHealth } from "@/llm/health";
import type { TaskLlmResolver } from "@/llm/resolver";
import { CAPABILITY, type AgentDefinition, type Classification, type ExecutionPlan } from "@/types";
import { capabilitiesOf, defaultWriteCapability, describeCapabilities, isAgentEnabled } from "./capabilities";
import { qaWarranted } from "./qaWarrant";
import { verificationPlan } from "./verificationPlan";
export { BROWSER_QA_REQUESTED, qaWarranted } from "./qaWarrant";
import { validatePlan } from "./planValidator";
import { extractJson } from "@/utils/json";
import { parseCtoDecision, type CtoDecision } from "./ctoDecision";
import { planningPrompt, PLAN_NODE_INSTRUCTIONS } from "@/prompts/planner";
import { ensureRoutable, gateArchitecture } from "./planRouting";
import type { RoutingHint } from "./planningHint";
import { conversationReplyCapability, pickPlannerModelSource } from "./plannerAgent";
import { researchFanoutPlan, researchFanoutRequest } from "@/prompts/research";
import { wantsVisualQa } from "@/utils/qaIntent";
import { defaultGatesForKind } from "@/api/functions/lib/subtaskContract";
import {
  extractRequirementsFallback,
  linkSubtasksToRequirements,
  normalizeLlmRequirements,
  type Requirement,
} from "@/api/functions/lib/requirements";

// The visual-QA intent heuristic lives in `@/utils/qaIntent` (the executor
// reads it too); re-exported for existing importers.
export { wantsVisualQa } from "@/utils/qaIntent";
import type { ExecutionPolicy } from "./policy";

export interface PlannerInput {
  command: string;
  classification: Classification;
  agents: AgentDefinition[];
  /**
   * Planner fallback: the global CTO, delivered by getRunContext when the
   * run's own agents have no enabled CTO. Used ONLY as the planner when
   * `agents` has no planner-capable agent; never routed a subtask.
   */
  plannerAgent?: AgentDefinition | null;
  /** Why the run's agents had no CTO (for degraded notes). */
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

import type { RoutingAdjustment } from "./planRouting";
export type { RoutingAdjustment };

/**
 * Plan 063: normalize the planner's top-level `due` output to a due date
 * (ms epoch). Only an ISO date string (YYYY-MM-DD, optionally with a time)
 * or a ms number is accepted; anything unparsable or already in the past
 * (beyond a day of slack) is dropped — a wrong date is worse than none.
 */
function isDigits(value: string): boolean {
  return value.length > 0 && [...value].every((ch) => ch >= "0" && ch <= "9");
}

export function parsePlanDue(value: unknown, now = Date.now()): number | undefined {
  const slackMs = 24 * 60 * 60 * 1000;
  if (typeof value === "number") return Number.isFinite(value) && value > now - slackMs ? value : undefined;
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (trimmed.length < 10) return undefined;
  const datePart = trimmed.slice(0, 10);
  if (datePart[4] !== "-" || datePart[7] !== "-") return undefined;
  const year = datePart.slice(0, 4);
  const month = datePart.slice(5, 7);
  const day = datePart.slice(8, 10);
  if (!isDigits(year) || !isDigits(month) || !isDigits(day)) return undefined;
  let timePart: string | undefined;
  if (trimmed.length >= 16 && (trimmed[10] === "T" || trimmed[10] === " ") && trimmed[13] === ":") {
    const hh = trimmed.slice(11, 13);
    const mm = trimmed.slice(14, 16);
    if (isDigits(hh) && isDigits(mm)) timePart = `${hh}:${mm}`;
  }
  // A bare date parses as UTC midnight; noon local keeps the calendar day
  // stable in every timezone the app runs in.
  const ms = Date.parse(timePart ? `${datePart}T${timePart}:00` : `${datePart}T12:00:00`);
  return Number.isFinite(ms) && ms > now - slackMs ? ms : undefined;
}

export async function createPlan(input: PlannerInput): Promise<PlannerResult> {
  const notes: string[] = [];
  // Cancellation is terminal for planning (Phase 4 hardening): an
  // already-aborted task gets NO plan at all — not even the
  // deterministic fallback — so a cancelled task can never proceed
  // into execution on a plan built after its cancellation.
  if (input.signal?.aborted) {
    throw new Error("Planning aborted: the task was cancelled or timed out");
  }
  // O7: an explicit `/research` task gets the fan-out plan (no planner call).
  const fanout = researchFanout(input, notes);
  if (fanout) return fanout;
  // A chat-level verification hint is deterministic: skip the planner LLM,
  // which keeps turning it into code work or an empty plan.
  if (input.routingHint?.kind === "testing" && input.policy.qaMode !== "never") {
    const forced = verificationPlan(heuristicPlan(input), input.command, "testing", input.policy.qaMode, input.requirements?.map((r) => r.id) ?? []);
    if (forced) {
      return {
        plan: withRequirements(withDefaultContracts(forced), input, null),
        createdBy: "fallback",
        notes: [...notes, "QA verification plan from chat routing hint"],
      };
    }
  }
  // O1: the planner has no persona; the CTO/fallback (else any enabled
  // agent) is only the model source of the call.
  const source = pickPlannerModelSource(input.agents, input.plannerAgent);
  const orchestrator = source?.agent ?? null;
  if (source?.viaTeamMember) notes.push(`${input.plannerFallbackReason ?? "CTO not in project team"}: planning on ${source.agent.name}'s model chain`);
  if (orchestrator) {
    // Pre-call budget gate (Phase 5) — OUTSIDE the try below on purpose:
    // the catch treats call errors as planner unavailability and degrades
    // to the heuristic plan, which would hide a budget stop.
    input.assertBudgetForCall?.();
    try {
      // The planner is an agent like any other: its LLM comes from its own
      // resolver chain (assignment → fallback assignment → pool), not from
      // a single task-wide config, unless no resolver was threaded in.
      // Plan 027: the planner needs structured output and room for its prompt.
      const planningPrompt = buildPlanningPrompt(input);
        let handles: FallbackHandle[];
        if (input.llmResolver) {
          handles = input.llmResolver.handlesFor(orchestrator, { callRole: "planner" });
        } else if (input.llmConfig) {
          handles = [{
            connectionId: "",
            connectionName: "(task config)",
            config: input.llmConfig,
            provider: createProviderForAgent(orchestrator, input.llmConfig),
          }];
        } else {
          throw new Error("No global LLM model is configured. Add a connection and a model in Settings → LLM & Models.");
        }
      const { result: response, servedBy } = await withSnapshotScope({ callRole: "planner", agentId: orchestrator._id, agentRole: orchestrator.role }, () => runLlmCallWithFallback(handles, [
        { role: "user", content: planningPrompt },
      ], {
        health: input.llmResolver ? providerHealth : undefined,
        signal: input.signal,
        taskGate: input.llmTaskGate,
      }));
      // Usage is always recorded: runLlmCallWithFallback estimates it
      // (flagged) when the provider omitted it.
      if (input.onTokenUsage) {
        const model = servedBy.config.model;
        await input.onTokenUsage(
          response.inputTokens ?? 0,
          response.outputTokens ?? 0,
          model,
          orchestrator.name,
          orchestrator._id,
          usageMetaFor(servedBy, response, "planner")
        );
      }
      const parsed = extractJson(response.content);
      const executorField = (parsed as Record<string, unknown> | null)?.executor;
      const ctoDecision = parseCtoDecision(executorField);
      // Plan 063: a deadline the request stated rides on the plan (never invented).
      const dueAt = parsePlanDue((parsed as Record<string, unknown> | null)?.due);
      const validation = validatePlan(
        parsed && typeof parsed === "object" && !Array.isArray(parsed)
          ? {
              ...(parsed as Record<string, unknown>),
              goal:
                (parsed as Record<string, unknown>).goal ??
                (parsed as Record<string, unknown>).summary ??
                input.command,
            }
          : parsed,
        input.policy.maxSubtasks,
        { taskKind: input.classification.kind, commands: input.classification.commands }
      );
      if (validation.notes) notes.push(...validation.notes);
      if (validation.ok && validation.plan) {
        const hinted = applyPlanningHints(splitForComplexity(validation.plan, input, notes), input.agents, {
          command: input.command,
          classification: input.classification,
          policy: input.policy,
          routingKind: input.routingHint?.kind,
          hasQaUrl: input.hasQaUrl,
        });
        const routed = ensureRoutable(hinted, input.agents);
        if (routed) {
          const plan = withRequirements(withDefaultContracts(gateArchitecture(regateQa(routed.plan, input), input, notes)), input, parsed);
          return {
            plan: dueAt ? { ...plan, dueAt } : plan,
            createdBy: "orchestrator",
            notes,
            droppedHintKeys: routed.dropped,
            routingAdjustments: routed.adjustments,
            ctoDecision,
          };
        }
        notes.push("planner output references capabilities that no enabled agent can serve");
      } else {
        notes.push(...validation.errors);
      }
    } catch (error) {
      // An abort is NOT planner unavailability: rethrow so the caller
      // ends the cancelled task instead of executing the fallback plan
      // the catch would otherwise degrade to (Phase 4 hardening).
      if (input.signal?.aborted) {
        throw error instanceof Error
          ? error
          : new Error("Planning aborted: the task was cancelled or timed out");
      }
      notes.push(
        `LLM planner unavailable: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  } else {
    notes.push(
      `no planner-capable agent found (${
        input.plannerFallbackReason ?? "CTO not in project team"
      }); using deterministic plan`
    );
  }
  // The abort may have landed while a successful response was being
  // processed: the plan it produced must not be used either.
  if (input.signal?.aborted) {
    throw new Error("Planning aborted: the task was cancelled or timed out");
  }

  // Apply the same CTO review/QA policy to fallback plans. Previously the
  // deterministic fallback bypassed applyPlanningHints, so a provider response
  // with empty/non-JSON content silently removed requested review and QA nodes.
  const fallback = applyPlanningHints(splitForComplexity(heuristicPlan(input), input, notes), input.agents, {
    command: input.command,
    classification: input.classification,
    policy: input.policy,
    hasQaUrl: input.hasQaUrl,
  });
  const routedFallback = ensureRoutable(fallback, input.agents);
  return {
    plan: withRequirements(withDefaultContracts(routedFallback ? gateArchitecture(regateQa(routedFallback.plan, input), input, notes) : fallback), input, null),
    createdBy: "fallback",
    notes,
    degradedReason: notes.join("; "),
    ...(routedFallback ? { droppedHintKeys: routedFallback.dropped, routingAdjustments: routedFallback.adjustments } : {}),
  };
}

/**
 * O7 research fan-out (plan 043): only for a command that starts with
 * `/research`. N read-only Researcher angles run in parallel, then one
 * synthesis node that depends on all of them. Validated with the read-only
 * lock; null (normal planning) when no enabled agent serves research.
 */
export function researchFanout(input: PlannerInput, notes: string[]): PlannerResult | null {
  const request = researchFanoutRequest(input.command);
  if (!request) return null;
  const validation = validatePlan(researchFanoutPlan(request, input.policy.maxSubtasks), input.policy.maxSubtasks, { taskKind: "research" });
  if (!validation.ok || !validation.plan) {
    notes.push(`research fan-out plan rejected: ${validation.errors.join("; ")}`);
    return null;
  }
  const routed = ensureRoutable(validation.plan, input.agents);
  if (!routed || routed.plan.subtasks.length !== validation.plan.subtasks.length) {
    notes.push("research fan-out needs an enabled Researcher; planning normally");
    return null;
  }
  return {
    plan: withRequirements(withDefaultContracts(routed.plan), { ...input, command: request.question, request: request.question }, null),
    createdBy: "orchestrator",
    notes: [...notes, `research fan-out: ${routed.plan.subtasks.length - 1} angles + synthesis`],
    routingAdjustments: routed.adjustments,
  };
}

/**
 * Plan 022 back-compat: every node the planner returns carries acceptance
 * gates. Nodes the planner added itself (review/QA hints, heuristic and
 * fallback plans) and LLM nodes the validator could not give a contract
 * get the defaults for their kind; explicit gates are kept as-is.
 */
export function withDefaultContracts(plan: ExecutionPlan): ExecutionPlan {
  return {
    ...plan,
    subtasks: plan.subtasks.map((subtask) =>
      subtask.acceptance ? subtask : { ...subtask, acceptance: defaultGatesForKind(subtask.kind) }
    ),
  };
}

/**
 * Plan 025: attach the task's requirements and map every subtask to them.
 * Requirements already fixed for the task (a replan) keep their ids; else
 * the planner's own `requirements` (same LLM response) are normalized,
 * and when they are missing or unusable the deterministic splitter runs.
 * Subtask ids the planner declared are kept (translated to r1…rn); a
 * requirement no subtask declared is linked by name where a subtask names
 * it, and otherwise stays unmapped for the coverage check to report.
 */
export function withRequirements(plan: ExecutionPlan, input: Pick<PlannerInput, "command" | "request" | "requirements">, parsed: unknown): ExecutionPlan {
  const request = input.request ?? input.command;
  let requirements: Requirement[];
  let idMap: Map<string, string> | undefined;
  if (input.requirements && input.requirements.length > 0) {
    requirements = input.requirements;
  } else {
    const raw =
      parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>).requirements
        : undefined;
    const normalized = normalizeLlmRequirements(raw, request);
    requirements = normalized?.requirements ?? extractRequirementsFallback(request);
    idMap = normalized?.idMap;
  }
  if (requirements.length === 0) return plan;
  return {
    ...plan,
    requirements,
    subtasks: linkSubtasksToRequirements(plan.subtasks, requirements, idMap),
  };
}

/**
 * High/ultra requests: one code_change node per concern (see
 * concernSplit). Room is left for the review/QA hints added afterwards.
 */
function splitForComplexity(plan: ExecutionPlan, input: PlannerInput, notes: string[]): ExecutionPlan {
  const { plan: split, split: keys } = splitMultiConcernNodes(plan, input.classification, {
    maxSubtasks: Math.max(1, input.policy.maxSubtasks - 2),
    agents: input.agents,
  });
  if (keys.length > 0) notes.push(`split multi-concern node(s) per concern: ${keys.join(", ")}`);
  return split;
}

export { pickOrchestrator, pickPlanner } from "./plannerAgent";

/** Builds the (persona-free) planning prompt. Exported for prompt-shape tests. */
export function buildPlanningPrompt(input: PlannerInput): string {
  return planningPrompt({
    ...input,
    capabilityList: describeCapabilities(input.agents),
    requirements: input.requirements?.map((requirement) => ({ id: requirement.id, text: requirement.text })),
  });
}

/**
 * Plan 005 Phase 3 Step 3.1: hints instead of mandates.
 *
 * Review and QA are added by the orchestrator only when the policy says so
 * (reviewMode/qaMode) AND a signal fires. "always" reproduces the legacy
 * behaviour of ensureRequiredSubtasks; "never" adds nothing; "auto" (the
 * default) adds the hint only on the risk/verification signals below.
 *
 * Hints never REMOVE plan nodes: an LLM plan that already carries a review
 * or QA node keeps it — EXCEPT under qaMode="never" (qa nodes dropped here for
 * every plan source) and for plans with no code change (responseOwner.ts).
 */
export function stripQaNodes(plan: ExecutionPlan): ExecutionPlan {
  const qaKeys = new Set(plan.subtasks.filter((s) => s.kind === "qa").map((s) => s.key));
  if (qaKeys.size === 0) return plan;
  return {
    ...plan,
    visualQa: undefined,
    subtasks: plan.subtasks
      .filter((s) => !qaKeys.has(s.key))
      .map((s, index) => ({
        ...s,
        dependencies: s.dependencies.filter((dep) => !qaKeys.has(dep)),
        order: index,
      })),
  };
}

export function applyPlanningHints(
  plan: ExecutionPlan,
  agents: AgentDefinition[],
  ctx: {
    command: string;
    classification: Classification;
    policy: Pick<ExecutionPolicy, "reviewMode" | "qaMode">;
    /** Chat's routing hint kind, e.g. "testing" for verification-only tasks. */
    routingKind?: string;
    /** Project has a QA/dev URL (resolveQaBaseUrl). */
    hasQaUrl?: boolean;
  }
): ExecutionPlan {
  const forced = verificationPlan(plan, ctx.command, ctx.routingKind, ctx.policy.qaMode);
  if (forced) return applyPlanningHintsInner(forced, agents, ctx);
  if (ctx.policy.qaMode === "never") {
    return applyPlanningHintsInner(stripQaNodes(plan), agents, ctx);
  }
  const hinted = applyPlanningHintsInner(plan, agents, ctx);
  // qaMode=auto is tightened (QA audit §5): browser QA only when the plan
  // touches UI or the user explicitly asked for browser verification. A QA
  // node the LLM emitted for backend/docs/test-only work is dropped.
  if (ctx.policy.qaMode !== "always" && !qaWarranted(hinted, ctx.command)) {
    return stripQaNodes(hinted);
  }
  return hinted;
}

function applyPlanningHintsInner(
  plan: ExecutionPlan,
  agents: AgentDefinition[],
  ctx: {
    command: string;
    classification: Classification;
    policy: Pick<ExecutionPolicy, "reviewMode" | "qaMode">;
    /** Project has a QA/dev URL (resolveQaBaseUrl). */
    hasQaUrl?: boolean;
  }
): ExecutionPlan {
  const subtasks = plan.subtasks.slice();
  const hasCodeChange = subtasks.some((subtask) => subtask.kind === "code_change");
  if (!hasCodeChange) return plan;

  const codeChangeKeys = subtasks
    .filter((subtask) => subtask.kind === "code_change")
    .map((subtask) => subtask.key);

  const riskSignal =
    RISK_SIGNAL.test(ctx.command) ||
    ctx.classification.kind === "multi" ||
    // High/ultra complexity (many concerns, risky or multi-domain change)
    // gets the review gate even when one capability does all of it.
    ctx.classification.complexity === "high" ||
    ctx.classification.complexity === "ultra" ||
    (() => {
      const capabilities = new Set(
        subtasks
          .filter((subtask) => subtask.kind === "code_change")
          .map((subtask) => subtask.capability)
      );
      return capabilities.size >= 2;
    })();

  let review = subtasks.find((subtask) => subtask.kind === "review");
  if (!review) {
    const hasReviewer = agents.some(
      (agent) => isAgentEnabled(agent) && capabilitiesOf(agent).includes(CAPABILITY.CODE_REVIEW)
    );
    // An agent that EXPLICITLY offers review capability counts as a signal
    // (it declared review as a capability it wants to perform), distinct
    // from merely having it in the capability list.
    const explicitReviewOffer = agents.some(
      (agent) =>
        isAgentEnabled(agent) &&
        agent.skills?.some((skill) => /review/i.test(skill))
    );
    // CTO decides when a review is needed. Risky or explicitly reviewable work
    // gets the quality gate; trivial changes stay minimal.
    const addReview =
      ctx.policy.reviewMode === "always" ||
      (ctx.policy.reviewMode !== "never" && (riskSignal || explicitReviewOffer));
    // "always" is the legacy mandate: review is added even when no enabled
    // agent serves code-review (ensureRoutable drops it afterwards if
    // unroutable). "auto" only adds when a reviewer actually exists.
    if (addReview && (hasReviewer || ctx.policy.reviewMode === "always")) {
      review = {
        key: uniqueKey("review", subtasks),
        title: "Review implementation diff for regressions",
        description: PLAN_NODE_INSTRUCTIONS.review,
        kind: "review",
        capability: CAPABILITY.CODE_REVIEW,
        dependencies: codeChangeKeys,
        order: subtasks.length,
      };
      subtasks.push(review);
    }
  }

  const hasQaAgent = agents.some(
    (agent) => isAgentEnabled(agent) && capabilitiesOf(agent).includes(CAPABILITY.BROWSER_TESTING)
  );
  if (hasQaAgent && !subtasks.some((subtask) => subtask.kind === "qa")) {
    // Tightened auto (QA audit §5): UI-touching change or an explicit
    // browser-QA request. Risk words, plain "tests" and a configured QA
    // URL alone no longer add browser QA.
    const addQa =
      ctx.policy.qaMode === "always" ||
      (ctx.policy.qaMode !== "never" && qaWarranted({ ...plan, subtasks }, ctx.command));
    if (addQa) {
      const visualQa = wantsVisualQa(ctx.command);
      subtasks.push({
        key: uniqueKey("qa", subtasks),
        title: visualQa ? "Verify responsive visuals" : "Validate HTML and browser reachability",
        description: visualQa
          ? PLAN_NODE_INSTRUCTIONS.qaVisual
          : PLAN_NODE_INSTRUCTIONS.qaStructural, 
        kind: "qa",
        capability: CAPABILITY.BROWSER_TESTING,
        dependencies: [review?.key ?? codeChangeKeys.at(-1) ?? ""].filter(Boolean),
        order: subtasks.length,
      });
    }
  }

  return {
    ...plan,
    strategy: subtasks.length > 1 ? "dag" : plan.strategy,
    // Record the visual-QA decision on the plan itself: the executor reads
    // this instead of re-parsing the command, so the two can never disagree.
    visualQa: subtasks.some((subtask) => subtask.kind === "qa")
      ? wantsVisualQa(ctx.command)
      : plan.visualQa,
    subtasks: subtasks.map((subtask, index) => ({ ...subtask, order: index })),
  };
}

const RISK_SIGNAL =
  /\b(auth(?:entication|orization|entication)?|login|sign-?in|password|token|session|oauth|jwt|permission|rbac|acl|security|vulnerab|xss|csrf|injection|secret|payment|billing|checkout|stripe|invoice|migrat(?:e|ion)|schema|concurr(?:ent|ency)|race|lock|transaction|balance)\b/i;

/**
 * Legacy entry point: every code change gets a review node, and QA when a
 * QA agent exists. Kept for the callers/tests that still express the old
 * mandate; createPlan now goes through applyPlanningHints instead.
 */
export function ensureRequiredSubtasks(
  plan: ExecutionPlan,
  agents: AgentDefinition[]
): ExecutionPlan {
  const policy: Pick<ExecutionPolicy, "reviewMode" | "qaMode"> = {
    reviewMode: "always",
    qaMode: "always",
  };
  return applyPlanningHints(plan, agents, {
    command: "",
    classification: { kind: "code_change", strategy: "single", reasons: [], suggestedCapabilities: [] },
    policy,
  });
}

function uniqueKey(base: string, subtasks: ExecutionPlan["subtasks"]): string {
  const used = new Set(subtasks.map((subtask) => subtask.key));
  if (!used.has(base)) return base;
  let index = 2;
  while (used.has(`${base}_${index}`)) index += 1;
  return `${base}_${index}`;
}

/**
 * Re-run the qaMode=auto gate after routing: relabeling a node to its real
 * owner's capability can turn a "UI" plan into a backend-only one.
 */
function regateQa(plan: ExecutionPlan, input: Pick<PlannerInput, "command" | "policy">): ExecutionPlan {
  if (input.policy.qaMode === "always") return plan;
  if (!plan.subtasks.some((s) => s.kind === "qa")) return plan;
  return qaWarranted(plan, input.command) ? plan : stripQaNodes(plan);
}

/** Shell-only plan for a run-command task (shared with the validator's command lock). */
function commandPlan(goal: string, commands: string[]): ExecutionPlan | null {
  if (commands.length === 0) return null;
  const plan = validatePlan(
    { goal, strategy: commands.length > 1 ? "dag" : "single", requiresApproval: false, maxConcurrency: 1, subtasks: [] },
    Number.MAX_SAFE_INTEGER,
    { taskKind: "command", commands }
  );
  return plan.ok && plan.plan ? plan.plan : null;
}

export function heuristicPlan(input: PlannerInput): ExecutionPlan {
  const { classification, command, agents } = input;
  const goal = command.slice(0, 500);
  const hasCapability = (capability: string) =>
    agents.some(
      (agent) => isAgentEnabled(agent) && capabilitiesOf(agent).includes(capability)
    );

  if (classification.kind === "conversation") {
    return {
      version: 1,
      goal,
      strategy: "direct",
      requiresApproval: false,
      maxConcurrency: 1,
      subtasks: [
        {
          key: "reply",
          title: "Reply to the user",
          description:
            PLAN_NODE_INSTRUCTIONS.reply,
          kind: "analysis",
          // O1: the chat-routed owner answers conversation, not the CTO.
          capability: conversationReplyCapability(command, agents, input.routingHint?.role),
          dependencies: [],
          order: 0,
        },
      ],
    };
  }

  if (classification.kind === "audit") {
    // Codebase audit: split into frontend/backend/security lanes when capable agents exist.
    const lanes: Array<{ key: string; title: string; capability: string; description: string }> = [];
    if (hasCapability(CAPABILITY.FRONTEND)) lanes.push({ key: "audit-frontend", title: "Audit frontend", capability: CAPABILITY.FRONTEND, description: PLAN_NODE_INSTRUCTIONS.auditFrontend });
    if (hasCapability(CAPABILITY.BACKEND)) lanes.push({ key: "audit-backend", title: "Audit backend", capability: CAPABILITY.BACKEND, description: PLAN_NODE_INSTRUCTIONS.auditBackend });
    if (hasCapability(CAPABILITY.SECURITY)) lanes.push({ key: "audit-security", title: "Security audit", capability: CAPABILITY.SECURITY, description: PLAN_NODE_INSTRUCTIONS.auditSecurity });
    if (hasCapability(CAPABILITY.CODE_REVIEW)) lanes.push({ key: "audit-consolidate", title: "Consolidate audit findings", capability: CAPABILITY.CODE_REVIEW, description: PLAN_NODE_INSTRUCTIONS.auditConsolidate });

    if (lanes.length > 1) {
      const subtasks = lanes.map((lane, i) => ({
        key: lane.key,
        title: lane.title,
        description: lane.description,
        kind: "audit" as const,
        capability: lane.capability,
        dependencies: lane.key === "audit-consolidate" ? lanes.filter((l) => l.key !== "audit-consolidate").map((l) => l.key) : [],
        order: i,
      }));
      return {
        version: 1,
        goal,
        strategy: "dag",
        requiresApproval: false,
        maxConcurrency: 1,
        subtasks,
      };
    }

    const capability = hasCapability(CAPABILITY.SECURITY)
      ? CAPABILITY.SECURITY
      : CAPABILITY.CODE_REVIEW;
    return {
      version: 1,
      goal,
      strategy: "single",
      requiresApproval: false,
      maxConcurrency: 1,
      subtasks: [
        {
          key: "audit",
          title: "Repository audit",
          description: PLAN_NODE_INSTRUCTIONS.audit,
          kind: "audit",
          capability,
          dependencies: [],
          order: 0,
        },
      ],
    };
  }

  if (classification.kind === "command") {
    // "run npm test" / "jalankan tes": one shell node per allowlisted
    // command, in request order; each command is approved when it runs.
    const shellPlan = commandPlan(goal, classification.commands ?? []);
    if (shellPlan) return shellPlan;
  }

  if (classification.kind === "research" && classification.investigation) {
    return {
      version: 1,
      goal,
      strategy: "single",
      requiresApproval: false,
      maxConcurrency: 1,
      subtasks: [
        {
          key: "investigate",
          title: "Investigate the code for bugs",
          description: PLAN_NODE_INSTRUCTIONS.investigation,
          kind: "research",
          capability: hasCapability(CAPABILITY.CODE_REVIEW) ? CAPABILITY.CODE_REVIEW : CAPABILITY.RESEARCH,
          dependencies: [],
          order: 0,
        },
      ],
    };
  }

  if (classification.kind === "research") {
    return {
      version: 1,
      goal,
      strategy: "single",
      requiresApproval: false,
      maxConcurrency: 1,
      subtasks: [
        {
          key: "research",
          title: "Answer the question",
          description:
            "Read the repository and answer the question with evidence. Do not modify files. " +
            'If code changes would help, end with a short plain-text "Suggested follow-up tasks" list; do not start them.',
          kind: "research",
          capability: hasCapability(CAPABILITY.RESEARCH)
            ? CAPABILITY.RESEARCH
            : CAPABILITY.CODE_REVIEW,
          dependencies: [],
          order: 0,
        },
      ],
    };
  }

  if (classification.kind === "multi") {
    const lowerCmd = command.toLowerCase();
    const isPricingOrDesign = ["pricing", "tier", "grid", "layout", "redesign"].some((w) => {
      const idx = lowerCmd.indexOf(w);
      if (idx === -1) return false;
      const before = idx === 0 || lowerCmd[idx - 1] < "a" || lowerCmd[idx - 1] > "z";
      const afterIdx = idx + w.length;
      const after = afterIdx >= lowerCmd.length || lowerCmd[afterIdx] < "a" || lowerCmd[afterIdx] > "z";
      return before && after;
    });
    const frontendTask: ExecutionPlan["subtasks"][number] = {
      key: "implement_frontend",
      title: isPricingOrDesign ? "Design token sync & responsive layout" : "Implement frontend changes",
      description: `Implement the frontend portion of: ${command}`,
      kind: "code_change",
      capability: CAPABILITY.FRONTEND,
      dependencies: [],
      order: 0,
    };
    const backendTask: ExecutionPlan["subtasks"][number] = {
      key: "implement_backend",
      title: isPricingOrDesign ? "Integrate Stripe checkout links" : "Implement backend changes",
      description: `Implement the backend portion of: ${command}`,
      kind: "code_change",
      capability: CAPABILITY.BACKEND,
      dependencies: [],
      order: 1,
    };
    // Multi-domain: the two implementation lanes only, plus the hints
    // applyPlanningHints adds from the policy (review on the risk signal,
    // QA when a QA agent exists and a signal fires).
    const multiSubtasks = [frontendTask, backendTask];
    const hinted = applyPlanningHints(
      { version: 1, goal, strategy: "dag", requiresApproval: true, maxConcurrency: 1, subtasks: multiSubtasks },
      agents,
      {
        command,
        classification,
        policy: input.policy,
        hasQaUrl: input.hasQaUrl,
      }
    );
    return hinted;
  }

  const single: ExecutionPlan = {
    version: 1,
    goal,
    // Single-domain code change: one code_change node, direct strategy.
    // Hints (review/QA) are added only on the risk signal or when the
    // policy says "always".
    strategy: "direct",
    requiresApproval: true,
    maxConcurrency: 1,
    subtasks: [
      {
        key: "implement",
        title: "Implement the change",
        description: command,
        kind: "code_change",
        // Plan 019: the classifier's capability (an LLM decision over the
        // registry), else the registry's writable agent. `general` keeps the
        // node unroutable — the scheduler blocks it with a recorded reason
        // instead of a keyword or a hardcoded default doing the routing.
        capability:
          classification.suggestedCapabilities[0] ??
          defaultWriteCapability(agents) ??
          CAPABILITY.GENERAL,
        dependencies: [],
        order: 0,
      },
    ],
  };
  return applyPlanningHints(single, agents, {
    command,
    classification,
    policy: input.policy,
    hasQaUrl: input.hasQaUrl,
  });
}
