# Plan 014: Orchestrator test must surface degraded planning, and agent output must match subtask kind

> Run each step, run its check, confirm the expected result. On a STOP condition, stop and report.

## Status

- Priority: P2
- Size: S
- Risk: LOW
- Dependencies: —
- Planned at commit `863fb9b369`, 2026-11-28

## Why this is needed

The first `/orchestest` export (`orchestest-hello-20261128-2015.json`) reported "All 5 checks passed" for the prompt `hello`. The trace also contains `plan.degraded` with reason `plan.subtasks must be a non-empty array`, `createdBy: "fallback"` and `routing.planner.mode: "heuristic"`: the planner LLM's JSON failed validation and a deterministic plan ran instead. Separately, the read-only `analysis` subtask returned `Hello! What specific change would you like? {"verdict":"approved","findings":[]}` — a review verdict JSON that does not belong to a plain reply.

## Target behaviour

- A test whose plan was rejected into a fallback is reported as "Needs attention" (`warn`), not "Passed"; a genuinely clean run still passes.
- An `analysis` / `research` / `audit` subtask never receives a review-verdict expected-output contract, even when the assigned agent also declares `code-review`; a `review` subtask still does.

## Current state

- `apps/web/lib/orchestest.ts:9-15` — `CheckStatus` has only `pass | fail | pending`; no degraded-plan signal.
- `apps/web/app/orchestest/page.tsx:40-48` — icon/tone maps have no `warn`; verdict label has no "Needs attention".
- `apps/api/functions/runs.ts:723-730` — the run projection already exposes `plan.createdBy` and `plan.degradedReason`.
- `apps/api/functions/lib/routing.ts:42-58` — `routing.planner.mode` is `"cto" | "fallback" | "heuristic" | "unknown"`.
- `apps/api/functions/schema.ts:76-84` — subtask kinds are `analysis | code_change | review | qa | research | audit | shell`.
- `packages/worker/src/execution/agentContext.ts:93,132-136` — `buildAgentExecutionContext` picks `expectedOutput` from agent capabilities only; it receives no subtask kind.
- `packages/worker/src/execution/agentExecutor.ts:1240-1247` — `priorContextFor` has `input.subtask` and is the only source of a curated context; it does not pass the kind.

## Decisions that must not change during execution

- The verdict stays a pure function of `api.runs.get`; no new backend query, no new event sink.
- A degraded plan is a warning, never a hard failure: the task may still have completed successfully.
- The fallback planner and the deterministic plan stay intact; this change reports them, not replaces them.
- No regex, no keyword routing, no change to approval, budget, sandbox or terminal-status guards.
- The capability-based contract stays as the fallback when no subtask kind is supplied (older callers).

## Steps

### Step 1: add a warning verdict for a degraded plan

Extend `CheckStatus` / `VerdictStatus` with `warn`, set the plan check to `warn` when `run.plan?.degradedReason` or `run.routing?.planner?.mode === "heuristic"` or `createdBy === "fallback"`, and include the reason in the check detail. Aggregate warnings into the summary.

**Check**: `cd apps/web && npm test` → the new degraded-plan case returns `warn` and the clean case still returns `pass`.

### Step 2: show the warning in the page

Add a `warn` icon/tone and a "Needs attention" verdict label in `app/orchestest/page.tsx`.

**Check**: `cd apps/web && npm run typecheck && npm run build` → green.

### Step 3: choose expected output from the subtask kind

Pass `subtaskKind` from `priorContextFor` into `buildAgentExecutionContext`. For `review` keep the review-verdict JSON; for `qa` keep the test-report contract; for `analysis` / `research` / `audit` / `code_change` / `shell` use the plain summary or files contract regardless of the agent's capabilities. Keep the current capability-based choice only when `subtaskKind` is absent.

**Check**: `npx --workspace=@fhara/worker vitest run tests/agentContext.test.ts` (or the narrowest existing suite) → green, including the negative case (a `code-review` agent on an `analysis` subtask gets no verdict JSON).

### Step 4: typecheck the worker

**Check**: `cd packages/worker && npm run typecheck` → green.

## Test plan

- Pure verdict test: clean run → `pass`; live run → `running`/pending; failed run → `fail`; degraded plan → `warn` with the reason.
- Context test: `analysis` subtask with a `code-review` agent → expected output is a plain summary; `review` subtask → verdict JSON; no kind → legacy capability behaviour.
- No live-provider or Playwright test; no default-suite slowdown.
