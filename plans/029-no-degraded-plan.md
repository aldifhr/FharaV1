# Plan 029: A failed planner fails the task

> Instructions for the implementer: run each step, run the check, confirm the
> expected result. On a STOP condition, stop and report. Do not guess. When
> done, set this plan's state in `plans/README.md`.

## Status

- Priority: P1
- Size: L
- Risk: HIGH (changes what happens when the LLM planner is unavailable)
- Dependencies: 028, 021
- Planned at: commit `191b857c2b`, 2026-11-29

## Why this is needed

When the LLM planner throws, times out or has bad credentials, `createPlan`
catches the error and builds a deterministic `heuristicPlan`, marks it
`createdBy:"fallback"` and executes it. The user sees a task that looks planned
while the actual planning step failed. They asked for fallbacks to be removed:
a task whose planner could not run must end explicitly, not keep going on a
guessed plan.

## Target behaviour

| Situation | Before | After |
| --- | --- | --- |
| Planner LLM timeout / bad credentials | degraded heuristic plan runs | task fails with the planner error in `taskEvents` |
| Planner unavailable (no source) | degraded heuristic plan runs | task fails with "no planner model source" |
| Abort / user cancel | already fails, no degrade | unchanged |
| `/research` special command | deterministic fan-out plan | unchanged (a command, not a failure fallback) |

## Current state

- `packages/worker/src/orchestrator/planner.ts:281-293` catch, `:294-300`
  no-planner branch, `:307-323` final return with `createdBy:"fallback"`.
- `packages/worker/src/orchestrator/planner.ts:640-853` `heuristicPlan`, consumed
  at `:310`. Also `planner.ts:180` deterministic verification plan — verify
  whether it depends on `heuristicPlan` before deleting the function.
- `packages/worker/src/orchestrator/planner.ts:838-841` writer default (plan 028).
- `packages/worker/src/orchestrator/plannerAgent.ts:27-44` `pickPlanner` /
  `pickPlannerModelSource`; `apps/api/functions/orchestration.ts:228-237,255,329-336,345-363`
  `resolvePlannerFallback` supplies the global CTO as planner **model source**.
- `packages/worker/src/services/runner/planning.ts:494-509` `logPlannerFallback`
  emits `plan.planner_fallback` (observability; keep or adapt, no new sink).
- Tests: `validation-failure.test.ts:12-23,25-35,76-81`, `planner.test.ts:56-67`,
  `orchRunQuality.test.ts:39-85`, `planningWatchdog.test.ts:84-97`,
  `phase4Hardening.test.ts:258-294`, `planningHint.test.ts:161-171`,
  `architectureGate.test.ts:180-189`, `plannerFallback.test.ts:20-51`.

## Decisions that must not change during execution

- One planning authority (CTO). This plan removes degraded planning, not the
  CTO's decision authority.
- Budget gate before every LLM call, one `AbortController` per task, and the
  terminal-status guard (late completion refused) stay.
- LLM provider failover stays.
- A planning failure is recorded in `taskEvents` / `lifecycleHistory`; no new
  tracing system.

## Steps

### Step 1: Make `createPlan` propagate planner failure

Replace the catch-to-heuristic branch with a thrown/returned error carrying the
reason. Remove `createdBy:"fallback"` and `degradedReason` from its result.
Keep the abort guard.

**Check**: `pnpm --filter @fhara/worker exec vitest run tests/validation-failure.test.ts tests/planner.test.ts tests/planningWatchdog.test.ts` → updated to expect failure, no fallback.

### Step 2: Fail the task through the existing terminal path

Wire the planning error to the runner's existing failure/completion path, so
the task ends `failed` with the reason. Do not invent a new status.

**Check**: `pnpm --filter @fhara/worker exec vitest run tests/phase4Hardening.test.ts tests/orchRunQuality.test.ts` → green; no test asserts a degraded plan after failure.

### Step 3: Remove the planner model-source last resort

Delete `resolvePlannerFallback` in `orchestration.ts` and the `viaTeamMember`
branch in `pickPlannerModelSource`; a run with no CTO and no planner source
fails at Step 1. Check `getRunContext` shape against `securityInvariants.test.ts`.

**Check**: `pnpm --filter @fhara/worker exec vitest run tests/architectureGate.test.ts tests/orchRunQuality.test.ts` and the API `plannerFallback` test → green.

### Step 4: Delete the now-dead deterministic plan

Remove `heuristicPlan` only after confirming no non-failure caller remains
(`/research` fan-out and verification plans stay). Update or delete its tests.

**Check**: `pnpm --filter @fhara/worker run typecheck` and `pnpm --filter @fhara/worker exec vitest run tests/planner.test.ts` → clean.

## Test plan

- Timeout, bad credentials and missing planner source each fail the task.
- The failure reason is present in the event trail.
- Abort still fails without a degrade (unchanged).
- A valid LLM plan still runs.

## Completion criteria

- [ ] No `createdBy:"fallback"` plan is produced.
- [ ] No `heuristicPlan` / planner model-source last resort remains.
- [ ] Named checks and both typechecks pass; `plans/README.md` updated.

## STOP conditions

- A non-negotiable rule in `AGENTS.md` must change.
- A check fails twice after a reasonable fix.
- The task needs a new persisted status (not allowed without a plan change).
