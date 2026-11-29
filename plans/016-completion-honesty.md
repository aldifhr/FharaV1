# Plan 016: Completion honesty — gaps, structural QA and misleading pass

> Run each step, run its check, confirm the expected result. On a STOP condition, stop and report.

## Status

- Priority: P1
- Size: L
- Risk: HIGH
- Dependencies: 014 (orchestest verdict), 007 (objective/decision contract)
- Planned at commit `863fb9b369`, 2026-11-28

## Why this is needed

Real /orchestest runs finished `done` with "All checks passed" while the requested file was never written (only `src/App.tsx` changed for an `about.tsx` request) and QA had only checked that a page loaded. A static audit found four independent code paths that let that happen.

## Target behaviour

- A requirement that names a file or a literal is not "covered" unless that file or literal appears in the evidence.
- A single-requirement run with missing evidence does not silently finish `done`.
- A planned code_change that never completes is not treated as a research/audit task.
- A QA verdict that only ran structural checks does not, by itself, satisfy an objective or a requirement.
- `/orchestest` shows a warning for `completionWarning` and a failure for `completed_with_gaps`.

## Current state

- `apps/api/functions/lib/requirements.ts:431-439` — any changed file emits `{kind:"files",status:"pass"}`; `computeRequirementCoverage` (`:484`) accepts it without comparing `Requirement.text` to the paths or staged content.
- `apps/api/functions/lib/requirements.ts:523-527` — `coverageBlocksDone` returns false for a single requirement with `missingEvidence`.
- `packages/worker/src/services/runner/coverage.ts:63-68` — only paths are passed, never content.
- `packages/worker/src/orchestrator/decisionEngine/objective.ts:67-71` — `codeChanges` uses completed nodes only; zero completed pushes "no code_change nodes … (research/audit task)", so skipped/blocked code work looks satisfied.
- `packages/worker/src/orchestrator/decisionEngine/objective.ts:124-134` and `requirements.ts:422-429` — `qa === "passed"` counts as objective and coverage evidence even when QA's own output says task-specific criteria were not asserted (`agentExecutor.ts:2111-2126`, `qaLoop.ts:242-253`).
- `apps/api/functions/runs.ts:674-694` — projects `completionWarning` but not `requirementCoverage`; `apps/web/lib/orchestest.ts:91-104` derives completion from `status === "done"` alone.

## Decisions that must not change during execution

- No new status enum: "completed with gaps" stays `failed` + `requirementCoverage.outcome` (backend AGENTS).
- The terminal-status guard, approval gate, budget gate and tool sandbox stay intact.
- Keep the QA disclosure text; this plan changes how its verdict is weighed, not what QA reports.
- No regex: file/literal checks use literal token splitting and `includes`, per root AGENTS.
- Do not weaken or delete a coverage/objective test to make a check pass.

## Steps

### Step 1: evidence must name what the requirement named

In `evidenceFor`, emit `files/pass` only when the serving subtask's file refs include a path token literally present in the requirement text; for a quoted literal, also check staged `newContent` (thread it from `coverage.ts`). Keep other evidence shapes unchanged.

**Check**: extend `requirements` tests — a requirement naming `src/about.tsx` with only `src/App.tsx` changed stays `missing_evidence`.

### Step 2: every gap blocks done

Remove the `requirements.length > 1` exception in `coverageBlocksDone`; update the tests that pin it.

**Check**: `npx --workspace=@fhara/api vitest run runtime/requirements.test.ts` (narrowest matching file) → green; a one-ask task with no passing evidence ends `failed` + `completed_with_gaps`.

### Step 3: planned-but-unfinished code_change is not "research"

In `evaluateObjective`, inspect `ctx.plan.subtasks` as well as completed nodes: if the plan has code_change nodes but none completed, push a `missing` entry instead of the research/audit evidence string.

**Check**: `npx --workspace=@fhara/worker vitest run tests/decisionEngine.golden.test.ts` → goldens updated only where the skipped-code case is now explicitly unmet.

### Step 4: structural-only QA is not objective evidence

Thread a `structuralOnly` flag from `state.qaChecks` (check label `structural check`) into `judgeObjective` and the coverage evidence; when set, do not count the QA verdict unless a passing acceptance gate or `verification.status === "passed"` exists. Keep the disclosure text.

**Check**: add a case where typecheck/build gates pass → objective satisfied; and one where only structural QA passed → objective unmet.

### Step 5: surface real completion state in /orchestest

Projection: add `requirementCoverage` alongside `completionWarning` in `runs.ts`. Verdict: completion check is `warn` for `completionWarning` and `fail` for `completed_with_gaps`; derive the degraded signal from any plan version, not only the latest.

**Check**: `cd apps/web && npm test` → new degraded/warning/gap cases in `orchestest.test.mjs`; `npm run typecheck`.

### Step 6: narrow typechecks

**Check**: API, worker and web typechecks → green; run the three affected test files above.

## Test plan

- Invariant: a run may only be reported clean when the requested file/literal, or another passing gate, actually exists.
- Negative: named file absent, single-requirement gap, skipped code_change, structural-only QA, coverage gap with status `done`.
- No live-provider or Playwright test in the default suite.
