# Plan 027: No fallback owner for a conversation reply

> Instructions for the implementer: run each step, run the check, confirm the
> expected result. On a STOP condition, stop and report. Do not guess. When
> done, set this plan's state in `plans/README.md`.

## Status

- Priority: P1
- Size: M
- Risk: MEDIUM (it changes who owns a conversation task)
- Dependencies: 001, 019, 021
- Planned at: commit `191b857c2b`, 2026-11-29
- Implemented at: 2026-11-29

## Verification evidence (2026-11-29)

- `pnpm --filter @fhara/worker exec vitest run tests/planningHint.test.ts tests/architectureGate.test.ts` → 36 passed.
- `pnpm --filter @fhara/worker run typecheck` → clean.
- Full `pnpm --filter @fhara/worker run test` → 2596 passed, 27 failed across 14 files
  (env-manifest drift, sandbox, git/worktree, MCP stdio and checkpoint suites);
  none of the failures are in the two files this plan changed.

## Why this is needed

A conversation task ("how do I run the project") was assigned to the CTO even
though the CTO is the single planning authority and the team had other roles.
`conversationReplyCapability` resolves an owner from the chat hint, then the
documentation owner, then **any** non-CTO agent, then the CTO. The last two arms
are guesses: they pick an executor because one exists, not because the request
named one. The result is a subtask sent to an arbitrary role, most often CTO,
which then reports it cannot run commands. Routing already fails closed for a
capability nobody declares (`capabilities.ts:159`); conversation replies are the
one path that still guesses.

## Target behaviour

| Situation | Before | After |
| --- | --- | --- |
| Chat hint names an enabled role | that role's first capability | that role's first capability |
| No hint, an agent declares `documentation-support` | `documentation-support` | `documentation-support` (resolved capability, not a guess) |
| No hint, no docs owner, other non-CTO roles exist | first non-CTO capability (guess) | `null` → reply node has no capability, scheduler refuses with a reason |
| No hint, only CTO enabled | CTO capability | `null` → same refusal |

## Current state

- `packages/worker/src/orchestrator/plannerAgent.ts:49-63` — the four-arm chain,
  including the non-CTO guess at `:60` and the CTO fallback at `:61`.
- `packages/worker/src/orchestrator/planner.ts:663` — the reply node always gets
  a `capability` string from that chain.
- `packages/worker/src/orchestrator/capabilities.ts:110-148` — `routeCapability`
  returns null with `allowFallback: false`; `:149-159` records the no-fallback
  reason. The scheduler already refuses a node nobody serves.
- `packages/worker/tests/architectureGate.test.ts:191-199` and
  `packages/worker/tests/planningHint.test.ts:153-164` pin the guessed-owner
  results and must be updated.

## Decisions that must not change during execution

- The CTO stays the single planning authority. This plan changes who **answers**
  a conversation task, not who plans. `pickPlannerModelSource` is a model source
  for the planner call and is out of scope.
- An explicitly requested role stays binding on the CTO's decision.
- The approval gate, budget gate, tool sandbox and terminal-task guard are
  untouched.
- No regex, keyword table or hardcoded role mapping is added.

## Steps

### Step 1: Remove the guessed arms from `conversationReplyCapability`

Return `string | null`. Keep only the hinted role (when it resolves) and the
registered `documentation-support` owner. Delete the "any non-CTO role" and
implicit-CTO arms.

**Check**: a direct call with only CTO, or with non-CTO roles but no docs owner,
returns `null`; a hinted role and a docs owner still resolve.

### Step 2: Carry `null` into the reply node without guessing

In `heuristicPlan` (`planner.ts:648-669`), set `capability` only when the resolver
returned one. A node without a capability is refused by the existing scheduler
route check, with the recorded no-fallback reason.

**Check**: `createPlan` for a conversation with no owner yields a reply node with
no capability; the refusal names the missing owner, not a guessed role.

### Step 3: Update the tests that pin the old fallbacks

Replace the guessed-owner expectations with `null` and add the refusal case. Do
not weaken any test that asserts an explicit or capability-resolved owner.

**Check**: `npx --workspace=@fhara/worker vitest run tests/planningHint.test.ts tests/architectureGate.test.ts` → green.

### Step 4: Narrow typecheck

**Check**: `npm run --workspace=@fhara/worker typecheck` → clean.

## Test plan

- Hint names a role → that role answers (unchanged).
- No hint, docs owner present → `documentation-support` (unchanged).
- No hint, no docs owner, other roles present → `null`, never a guessed role.
- No hint, CTO only → `null`, never the CTO.
- The refusal reason is the existing no-fallback reason, not a new message.

## Completion criteria

- [ ] `conversationReplyCapability` cannot return a capability from an arbitrary
      agent or from the CTO.
- [ ] A conversation reply with no resolved owner is refused, not assigned.
- [ ] The two named test files pass; the worker typecheck passes.
- [ ] `plans/README.md` state updated.

## STOP conditions

- A non-negotiable rule in `AGENTS.md` must change.
- A check fails twice after a reasonable fix.
- The change needs work outside this repository.
