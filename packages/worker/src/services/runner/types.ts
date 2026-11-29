import type { LoadAwareDecision } from "@/orchestrator/loadAwareRouting";
import type { PerformanceDecision } from "@/orchestrator/performanceRouting";
import type { PerformanceScore } from "@/api/functions/lib/agentPerformance";
import type { ModelRoutingInfo } from "@/llm/resolver";
import type { RepeatedOutputGuard, StallThresholds } from "@/utils/stallDetector";
import type {
  WorkerApi,
  WorkerExecutionId,
  WorkerProject,
  WorkerTask,
} from "@/workerApi";
import type { ExecutionPolicy } from "@/orchestrator/policy";
import type { SnapshotReviewVerdict, StageOrder } from "@/orchestrator/decisionEngine/stageOrder";
import type { ReviewResult } from "@/utils/json";
import type { FileDiff } from "@/tools/gitDiff";
import type { EvaluationCheck } from "@/types/execution";
import type { BudgetTracker } from "@/orchestrator/budget";
import type { SharedTaskContext } from "@/orchestrator/taskContext";
import type {
  AgentDefinition,
  Classification,
  ExecutionPlan,
  PlanSubtask,
} from "@/types";
import type { GlobalLLMConfig } from "@/llm";
import type { TaskLlmResolver } from "@/llm/resolver";
import type { TokenUsageFn } from "@/types/llm";
import type { QaCheckRecord, QaVerdict } from "@/types/qa";
import type { DynamicSubtaskOrigin } from "@/types/subtask";
import type { WebClient } from "@/tools/webClient";
import type { LlmConcurrencyGate } from "@/effects/llmCall";
import type { McpRunConfig } from "@/mcp/registry";
import type { WebReachConfig } from "@/execution/webReachTools";
import type { SchedulerResult } from "@/scheduler/dagScheduler";
import type { RecordedStep } from "@/api/functions/lib/restartContinuation";
import type { CtoFirstConfig, DecisionTurnPort } from "@/decisionTurn/port";
import type { NativeProviderDriver } from "@/execution/codexProvider";

/**
 * Runtime dependencies the runner needs. One sink per concern: every
 * backend call goes through `api` (never the FharaRuntime HTTP API directly).
 */
export interface RunnerDeps {
  api: WorkerApi;
  workerId: string;
  policy: ExecutionPolicy;
  workspaceRoot: string;
  log: (...args: unknown[]) => void;
  /**
   * Fired by the worker entrypoint on SIGINT/SIGTERM: every in-flight task
   * aborts promptly and is left for lease-expiry recovery (not failed).
   */
  shutdownSignal?: AbortSignal;
  /** GOAT G13: the decision-turn backend (decisionTurns.ts); absent = no CTO-first routing. */
  decisionTurns?: DecisionTurnPort;
  /** GOAT G13: FHARA_CTO_QUESTIONS / FHARA_CTO_QUESTION_TTL_MS. */
  ctoFirst?: CtoFirstConfig;
  /** GOAT G13 test seam: replaces the decision turn's provider call. */
  decisionTurnAsk?: (prompt: string, signal: AbortSignal) => Promise<string>;
}

/**
 * In-memory execution state for one task run (Phase 4). Seeded from the DB
 * by `buildStateFromDb`, mutated by the DAG, and read by finalize and the
 * objective evaluation.
 */
export interface RunState {
  priorOutputs: Map<string, string>;
  qaVerdicts: Record<string, QaVerdict>;
  /** The exact checks each QA node ran (labels + statuses). Feeds the
   * specific pass message instead of a generic template. */
  qaChecks?: Record<string, QaCheckRecord[]>;
  reviewVerdicts: Record<string, ReviewResult>;
  /**
   * Exec-pipeline: the latest review verdict per change-set snapshot id
   * (snapshotIdForChanges). Approval is only requested for a snapshot whose
   * entry is "approved"; a verify / QA fix makes a new snapshot that has
   * no entry until it went back through the review loop.
   */
  reviewBySnapshot?: Record<string, SnapshotReviewVerdict>;
  fileChanges: Map<string, FileDiff>;
  /** Applied file paths per producing subtask key (Phase 5 Step 5.1). */
  appliedFilesBySubtask: Map<string, string[]>;
  /**
   * Last static verification result, once it has run (Phase 5 Step 5.1).
   * `checks` are the individual checks of that run, so finalize can reuse
   * them when the verified content has not changed since.
   */
  verification?: {
    status: "passed" | "failed" | "skipped" | "skipped_env";
    details?: string;
    checks?: EvaluationCheck[];
  };
  /**
   * Content fingerprint (path + change type + new content hash of every
   * change) the last static verification ran against. Finalize reuses
   * `verification` instead of re-running the suite when it still matches.
   */
  lastContentHash?: string;
  /**
   * Set when the run must end failed WITHOUT a replan (a verify-fix loop
   * that could not change anything, or that repeated itself): a replan
   * would only rebuild the same loop. taskRunner fails the task with it.
   */
  terminalFailure?: string;
  /**
   * Plan 022: each node's delivered output in this run (gate evidence).
   * priorOutputs is not filled on every decision path.
   */
  deliveredOutputs?: Map<string, string>;
  /** Plan 022: the individual checks of that last verification (gate evidence). */
  verificationChecks?: Array<{ name: string; status: string; details?: string }>;
  feedback: string[];
  /**
   * Plan 022: escalations seen in this processTask invocation, by
   * `${subtaskKey}:${kind}` (a repeat after the CTO's replan goes to the user).
   */
  escalationCounts?: Map<string, number>;
  /**
   * Plan 022: escalations the CTO (or the user's answer) allowed, so the
   * executor's deterministic guard does not stop on them again.
   */
  allowedEscalations?: Array<{ kind: string; detail?: string }>;
  /** G4: subtasks a dead worker cut off, continued instead of re-run (state.ts). */
  continuations?: Map<string, SubtaskContinuation>;
}

/** G4: how a cut-off subtask restarts (resume.ts `prepareContinuation`). */
export type SubtaskContinuation =
  | { allowed: true; attempt: number; steps: RecordedStep[]; text: string; sideEffects: string[] }
  | { allowed: false; reason: string };

/**
 * Inputs to one `executePlan` run. Both `processTask` and `resumeTask`
 * assemble this once and hand it to the extracted run stages.
 */
export interface ExecutePlanInput {
  deps: RunnerDeps;
  task: WorkerTask;
  project: WorkerProject;
  workspacePath: string;
  agents: AgentDefinition[];
  /**
   * Planner-only fallback CTO (getRunContext): the decision advisor runs on
   * it when `agents` has no CTO. Never an executor.
   */
  plannerAgent?: AgentDefinition | null;
  plan: ExecutionPlan;
  state: RunState;
  feedback?: string;
  approvalResolved?: boolean;
  approvalMode: "ask" | "auto";
  completedKeys: Set<string>;
  /**
   * Per-task abort controller (Phase 4): armed by the caller
   * (processTask / resumeTask) with the policy.taskTimeoutMs deadline;
   * the cancel polling below fires it when the task row turns terminal,
   * and its signal is combined into every subtask execution.
   */
  taskAbort?: AbortController & { bump?: () => void };
  /** Orchestrator wiring: budget + shared context + classification (both processTask and resumeTask pass them since Phase 4). */
  budget?: BudgetTracker;
  /**
   * Pre-call budget gate closure (Phase 5): forwarded into every
   * subtask execution; enforce mode throws BudgetExhaustedError before
   * the call, warn mode emits the runner's budget.warning event.
   */
  assertBudgetForCall?: () => void;
  sharedContext?: SharedTaskContext;
  classification?: Classification;
  llmConfig?: GlobalLLMConfig;
  /**
   * Plan 035: the app-wide OpenCode runtime ("api" | "opencode") and the
   * model the CLI runs. Undefined = the setting was never written, so the
   * worker keeps its legacy behaviour (the per-agent value, then the env
   * default). The app-wide setting wins over both.
   */
  opencodeRuntime?: "api" | "opencode";
  opencodeModel?: string;
  /**
   * Plan 057: the provider CLI behind the native runtime, from the app-wide
   * setting. Undefined = the worker's env fallback (ORCHESTRATOR_NATIVE_DRIVER).
   */
  nativeDriver?: NativeProviderDriver;
  /** Per-agent LLM resolver (Phase 2); executors resolve their own agent's chain from it. */
  llmResolver?: TaskLlmResolver;
  /** Per-task QA base URL (project qaUrl > devUrl > env fallback), threaded to the QA executor. */
  qaBaseUrl?: string;
  /** The plan version the executed plan was persisted under; dynamic-subtask checkpoints are written against it. */
  planVersion?: number;
  /** Per-task LLM gate (Phase 4 hardening), threaded into every subtask LLM call. */
  llmTaskGate?: LlmConcurrencyGate;
  /** Plan 009: MCP tool provider for this run; absent means "no MCP tools". */
  mcp?: McpRunConfig;
  /** Plan 036: the Agent Reach web tool for read-only agents; absent means "no web tool". */
  webReach?: WebReachConfig;
  /**
   * Usage sink for plan-level LLM calls (the decision advisor). Threaded
   * from the caller's recorder so advisor spend is metered in the same
   * BudgetTracker and tokenUsage table as subtask calls.
   */
  onTokenUsage?: TokenUsageFn;
  worktree?: { branchName: string; worktreePath: string };
  /** Plan 022: replans the caller can still afford (escalation routing). Unset = 0. */
  replansLeft?: number;
  /**
   * Persist dynamically spawned subtasks (Phase 4 hardening): called
   * the moment a delegation/fix/review-fix subtask is added to the
   * plan, with the full updated plan, so a worker restart recovers the
   * whole DAG instead of only the initial plan.
   */
  onDynamicSubtasks?: (request: {
    added: PlanSubtask[];
    origin: DynamicSubtaskOrigin;
    plan: ExecutionPlan;
    version: number;
  }) => Promise<void>;
}

/** Result of applying staged file changes: the applied paths or a terminal stop. */
export type ApplyStagedResult =
  | { applied: string[] }
  | { stop: "cancelled" | "failed" };

/**
 * The `applyStaged` closure (Plan 005 Step 5.2): the ONE place staged
 * file changes reach the workspace. Shared by the main apply phase and
 * the QA/verification fix loops so a correction actually lands before
 * re-running. A stop result maps to the caller's terminal outcome — a
 * cancellation or an apply failure is never retried or replanned here.
 */
export type ApplyStagedFn = (
  changes: FileDiff[],
  actor: "user" | "orchestrator"
) => Promise<ApplyStagedResult>;

/** The `runNodes` scheduler closure: run a set of subtasks through the DAG. */
export type RunNodesFn = (nodes: PlanSubtask[]) => Promise<SchedulerResult>;

/**
 * Shared mutable state for one `executePlan` run. The extracted stages
 * (`runNodes`, `handleNodeOutcome`, the review/QA/verification loops)
 * all read and mutate this context instead of closing over locals, so
 * `executePlan` builds it once and stays a thin orchestration.
 *
 * Scalars must be accessed as `ctx.<scalar>` (a destructured copy would
 * not be visible); reference-type containers may be destructured —
 * mutations through the shared reference are visible to every stage.
 */
export interface RunContext {
  input: ExecutePlanInput;
  /** Deadlock & stall detector thresholds (env-configurable; see utils/stallDetector). */
  stallThresholds?: StallThresholds;
  /** Repeated-output guard shared by the review / verification / QA fix loops. */
  repeatGuard?: RepeatedOutputGuard;
  deps: RunnerDeps;
  task: WorkerTask;
  project: WorkerProject;
  plan: ExecutionPlan;
  state: RunState;
  agents: AgentDefinition[];
  browser: WebClient;
  taskId: string;

  /**
   * Node groups precomputed before any dynamic node is added. The review
   * and QA loops re-run their own nodes only — a dynamic node must never
   * join these groups.
   */
  implementationNodes: PlanSubtask[];
  reviewNodes: PlanSubtask[];
  qaNodes: PlanSubtask[];
  reviewNodeKeys: string[];
  /** Capabilities the stored plan already schedules (pre-dynamic). */
  plannedCapabilities: string[];

  /** Policy is in enforce mode: a budget BLOCKED evaluation halts scheduling. */
  budgetEnforced: boolean;
  /** Authoritative orchestrator mode is active for this run. */
  authoritative: boolean;
  /** The decision engine replaces the advisory evaluation path. */
  decisionEngine: boolean;

  // --- Mutable scalars (always read/write via `ctx.<name>`) --------------
  decisionStep: number;
  /** Latched when the decision step bound is hit (Plan 005 Step 5.4). */
  stepLimitHit: boolean;
  /** Latched when a budget BLOCKED evaluation halts scheduling. */
  budgetHalt: boolean;
  /**
   * Plan 004: why a non-budget BLOCKED halted the run. Null while nothing is
   * blocked; set, the run is not on the budget-exhausted path.
   */
  blockedReason: string | null;
  /** True once this run is cancelled — by the status poll or the deadline signal. */
  cancelled: boolean;
  /** Latched when a decision-terminal outcome ends scheduling (plan 013 step 3). */
  decisionTerminal: boolean;
  /** Objective missing list carried by the first replan outcome. */
  replanFeedback: string | null;
  /** True while a review/QA staged loop owns the remaining work. */
  inStageLoop: boolean;
  /**
   * Plan 019: the live QA checklist card of the QA pass in flight. runNodes
   * folds each QA `task.check` into it; the QA loop posts the final state.
   */
  qaCard?: {
    key: string;
    iteration: number;
    rows: import("@/api/functions/cardTypes").QaCardRow[];
    url?: string;
    agentId?: string;
  };
  /** The question this invocation paused for (plan 013 step 4). */
  waitingForInput: string | null;
  /** O1/O2: a CTO architecture verdict that ends this invocation (revise → replan, stop → held for the user). */
  archDecision?: { verdict: "revise" | "stop"; reason: string } | null;
  /** Plan 022: an escalation was routed in this invocation (replan or question). */
  escalated: boolean;
  /** Plan 022: the user paused the task; no new subtask starts. */
  paused: boolean;
  /**
   * Latched when a stage loop (verification / QA fix in ask mode) requested
   * an apply approval and the run must end as `waiting_approval`.
   */
  pendingApproval?: boolean;
  /** Exec-pipeline: the stage order this invocation runs (decideStageOrder); unset = legacy. */
  stageOrder?: StageOrder;
  delegationSeq: number;
  fixSeq: number;
  lastStatusCheck: number;

  // --- Reference-type containers (safe to destructure) -------------------
  /** Completion state for THIS run (seeded from `input.completedKeys`). */
  runCompleted: Set<string>;
  /** Keys of delegation / fix / recovery nodes added after planning. */
  dynamicKeys: Set<string>;
  /** Per-branch capability chain per subtask key (root first). */
  chainByKey: Map<string, string[]>;
  /** Orchestrator fix rounds a subtask already sits in (0 = plan/delegation, 1 = fix). */
  fixDepthByKey: Map<string, number>;
  /** Live per-agent execution counts (delegation + scheduler start gates). */
  activeByAgent: Map<string, number>;
  executionIds: Map<string, WorkerExecutionId>;
  /** Last posted chat text per agent+subtask (duplicate suppression). */
  lastPostedMessage: Map<string, string>;
  /** Resolved agent per subtask key (memoized `assign`). */
  agentByKey: Map<string, AgentDefinition>;
  /** Load-aware routing is on for this run (project setting, else env). */
  loadAwareRouting: boolean;
  /** Running executions per agent across all tasks, refreshed per runNodes (load-aware only). */
  loadSnapshot: Map<string, number>;
  /** Picks the load-aware router changed, by subtask key (logged on subtask.routed). */
  loadAwareByKey: Map<string, LoadAwareDecision>;
  /** Plan 027: performance routing is on for this run (project setting, else env). */
  performanceRouting: boolean;
  /** `${agentId}::${capability}` → score, refreshed per runNodes batch (10 min TTL). */
  performanceScores: Map<string, PerformanceScore>;
  performanceScoresAt: number;
  /** Performance routing decision per subtask key (logged on subtask.routed). */
  performanceByKey: Map<string, PerformanceDecision>;
  /** Executor model choice + reason per subtask key (logged on subtask.routed). */
  modelRoutingByKey: Map<string, ModelRoutingInfo>;

  // --- Helpers (built once by `executePlan`) ------------------------------
  assign: (key: string) => AgentDefinition | null;
  nextOrder: () => number;
  uniqueSubtaskKey: (base: string) => string;
  persistDynamic: (
    added: PlanSubtask[],
    origin: DynamicSubtaskOrigin
  ) => Promise<void>;
  /** True once this run is cancelled — by the status poll or the deadline signal. */
  taskCancelled: () => boolean;
  applyStaged: ApplyStagedFn;
  runNodes: RunNodesFn;
}
