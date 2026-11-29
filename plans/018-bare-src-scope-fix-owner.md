# Plan 018: A bare `src` scope must not make every critical finding unowned

> Instructions for the implementer: run each step, run the check, confirm the
> expected result. On a STOP condition, stop and report. Do not guess. When
> done, set this plan's state in `plans/README.md`.

## Status

- Priority: P2
- Size: S
- Risk: MEDIUM (it changes who receives a fix; a wrong owner writes the wrong
  files)
- Dependencies: 004 (now merged: an unowned severe finding is BLOCKED)
- Planned at: commit `0dde373`, 2026-11-29

## Why this is needed

A `code_change` subtask declares `allowedPaths`, the files it may modify. A
single-app repository's plan commonly declares the whole source tree —
`allowedPaths: ["src"]` — which the executor accepts: `isPathWithinOwnership`
allows every file under `src`.

`pickFixOwner` refuses that same scope on purpose
(`ownership.ts:79`, `// generic src/ matches everything — skip`). With plan
004 merged, a refused owner is no longer a quiet "no follow-up": a critical or
high finding with no owner returns `BLOCKED` with `unowned_finding`
(`delegation.ts:264`). The task therefore stops instead of being fixed by the
agent that wrote the file — for a scope the executor considered perfectly
valid when the write happened.

Failure mode: QA reports "invalid credentials accepted" for `src/auth.ts`; the
plan's only code_change node is scoped `["src"]`; nobody is found as owner; the
run blocks with "no writable fix owner exists" and the finding stays open,
although exactly one agent wrote that file in this run.

## Target behaviour

| Situation | Today | After |
| --- | --- | --- |
| Findings in `src/auth.ts`, one code_change scoped `["src"]` | unowned → `BLOCKED` | the writer of that node gets the fix |
| Findings on `README.md`, one code_change scoped `["src"]` | unowned → `BLOCKED` | unowned: the finding is outside the scope that node wrote |
| Two code_change nodes, scopes `["src/web"]` and `["src/api"]` | narrowest scope wins | unchanged |
| No `allowedPaths` at all, one code_change node | unowned → `BLOCKED` | still unowned: an unrestricted node claims nothing |

## Current state

- `packages/worker/src/orchestrator/ownership.ts:62` — `pickFixOwner`.
- `packages/worker/src/orchestrator/ownership.ts:72` — no finding paths means
  no owner.
- `packages/worker/src/orchestrator/ownership.ts:79` — a bare `src` scope is
  skipped entirely.
- `packages/worker/src/orchestrator/ownership.ts:108` — `ownerForFix`, the one
  rule for review, QA, verification and orchestrator findings.
- `packages/worker/src/orchestrator/delegation.ts:262-267` — an unowned severe
  finding now returns `BLOCKED` with `unowned_finding` (plan 004, merged).
- `packages/worker/src/utils/ownershipPaths.ts` — `isPathWithinOwnership`, the
  executor's rule (`execution/agentExecutor.ts:1110`, `:1874`): a scope covers
  the files under it, so `["src"]` is a valid write scope there.
- `packages/worker/tests/ownership.test.ts:109-113` — pins today's refusal
  ("never treats a bare src scope as a match"), so the change must update this
  test deliberately, not delete it.

## Decisions that must not change during execution

- The longest matching scope still wins; a narrower node is never overwritten by
  a broader one.
- An unrestricted node (`allowedPaths` absent) is still no owner claim: a plan
  that declares nothing must not silently own every finding.
- The fix owner must be able to write: `canWriteAny` stays the last gate.
- An unowned severe finding never becomes `COMPLETE` (plan 004). This plan only
  widens who can be found as owner, not what happens when nobody is.
- No schema change and no new event type.

## Steps

### Step 1: Accept a broad scope as the last resort, not never

In `pickFixOwner`, keep skipping the generic `src` scope while a narrower
scope matches, and fall back to it when nothing narrower does **and** the node
is the only code_change candidate for that file. Record which scope was used so
the event can say it.

**Check**: `npx vitest run tests/ownership.test.ts` → the new cases pass and
the longest-prefix cases are unchanged.

### Step 2: Keep the "no claim" rule for an absent scope

`allowedPaths` absent must still return no owner. Add that case next to the new
one so the two rules cannot be confused later.

**Check**: same suite; the case fails if the fallback is written as "any
code_change node owns any finding".

### Step 3: Say which owner was found in the log

The fix event (`qa.fix_started`, `review.fix_started` and their `_unowned`
twins) already carries `agent`; add the scope it was attributed through to the
payload so an unexpected owner is traceable.

**Check**: `npx vitest run tests/qaTaskRunner.test.ts tests/decisionEngine.fixOwner.test.ts`
→ the events name the agent and the scope.

## Test plan

- One code_change scoped `["src"]` + a finding in `src/auth.ts` → that node's
  writer owns the fix (today: `BLOCKED`).
- A finding on `README.md` with the same plan → still unowned.
- Two nodes (`src/web`, `src/api`) → narrowest still wins; the broad fallback
  never beats a narrow match.
- `allowedPaths` absent → unowned, unchanged.
- A node whose routed agent cannot write → unowned, unchanged.

## Completion criteria

- [ ] A plan scoped `["src"]` no longer blocks on every critical finding.
- [ ] The longest-prefix rule and the no-scope rule still hold, each with a test.
- [ ] The `_unowned` event is emitted only when nobody could be found.
- [ ] Worker typecheck and the ownership / QA / review suites green.
- [ ] `plans/README.md` state updated.

## STOP conditions

- A fix is attributed to an agent that never wrote the file in this run.
- An unowned finding can reach `COMPLETE`.
- A check fails twice after a reasonable fix.
