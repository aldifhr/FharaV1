# Plan 028: No fallback routing or last-resort owner

> Instructions for the implementer: run each step, run the check, confirm the
> expected result. On a STOP condition, stop and report. Do not guess. When
> done, set this plan's state in `plans/README.md`.

## Status

- Priority: P1
- Size: L
- Risk: MEDIUM (changes which tasks are runnable)
- Dependencies: 019, 027
- Planned at: commit `191b857c2b`, 2026-11-29

## Why this is needed

A task whose capability has no real owner can still be handed to a guessed
agent. `ORCHESTRATOR_ALLOW_FALLBACK` (default off) is an opt-in last resort:
`routeCapability` picks the highest-priority non-CTO agent that happens to
satisfy the permission test, and `defaultWriteCapability` picks a writer for a
degraded plan. Both make a wrong route look legitimate. The user asked to
remove fallbacks rather than keep adding them: unserved work must be BLOCKED
with a reason, never silently reassigned.

## Target behaviour

| Situation | Before | After |
| --- | --- | --- |
| Capability undeclared, `allowFallback:true` | highest-priority non-CTO agent | BLOCKED with `unroutedReason` |
| Degraded code-change node with no classified capability | `defaultWriteCapability` writer | `general` sentinel → BLOCKED with reason |
| `ORCHESTRATOR_ALLOW_FALLBACK` set | enables last resort | knob removed; no last resort exists |

## Current state

- `packages/worker/src/orchestrator/policy.ts:88-94,360` — `allowFallback`
  field and env read.
- `packages/worker/src/orchestrator/capabilities.ts:109-146` — fallback branch;
  `:179-200` `defaultWriteCapability`.
- Call sites passing the flag: `orchestrator.ts:68-70,377-383`, `delegation.ts:195,375,458`,
  `decisionEngine/overrides.ts:147-156`, `decisionEngine/index.ts:112-119`,
  `services/runner/decision.ts:562,575`, `services/runner/runContext.ts:104-149`,
  `services/runner/planReview.ts:27-44,79-88`.
- `decision.ts:315,352,440` already pass `false` — these stay and become the
  only behaviour.
- `packages/config/env-manifest.json`, `.env.example`, `packages/worker/tests/config/legacyEnv.ts:164`
  declare the knob; `tests/regressSecurity.test.ts:248,265-267` pins its default.
- Tests that opt in: `capabilitiesWriterFallback.test.ts`, `capabilities.test.ts:67-79`,
  `routingCorrectness.test.ts:58-74`, `loadAwareRouting.test.ts:57-63`, and
  POLICY fixtures in `phase4Runner`, `phase5Runner`, `phase6Delegation`,
  `phase6Completion`, `execPipeline`, `orchestratorLive.integration`,
  `requirementsTrace`, `restartContinuation`, `decisionEngine.golden`.

## Decisions that must not change during execution

- LLM provider failover (`effects/llmCall.ts:431 runLlmCallWithFallback`) stays.
- Terminal-task guard, approval gate, budget gate and tool sandbox stay.
- The CTO stays the single planning authority; a validated CTO decision still
  overrides the computed primary agent.
- No keyword table, regex or hardcoded role mapping is added.
- Env/schema removals follow the additive/reversible rule: keep the stored
  field where a persisted row may still carry it; stop reading the knob.

## Steps

### Step 1: Remove the routing fallback branch

Delete `allowFallback` from `capabilities.ts` and make `routeCapability` always
use the exact-capability result. Update every call site listed above to call it
without the option.

**Check**: `pnpm --filter @fhara/worker exec vitest run tests/capabilities.test.ts tests/routingCorrectness.test.ts` → green; `capabilitiesWriterFallback.test.ts` rewritten to assert null, not a guessed agent.

### Step 2: Remove `defaultWriteCapability`

In `planner.ts:838-841`, keep only the classified capability, else the
unroutable `general` sentinel. Delete the export and update `registryRouting.test.ts:176-179`.

**Check**: `pnpm --filter @fhara/worker exec vitest run tests/registryRouting.test.ts tests/planner.test.ts` → green.

### Step 3: Stop reading `ORCHESTRATOR_ALLOW_FALLBACK`

Remove it from `policy.ts`, regenerate the env manifest/example with the repo
script, and update the config/security tests and POLICY fixtures that set it.

**Check**: `pnpm --filter @fhara/worker exec vitest run tests/config tests/regressSecurity.test.ts` → green; worker typecheck clean.

## Test plan

- An undeclared capability resolves to no agent and blocks with `unroutedReason`.
- No test sets `allowFallback:true` afterwards.
- A degraded code-change node with no classification is unroutable, never a writer.

## Completion criteria

- [ ] No `allowFallback` option or env knob remains in worker source.
- [ ] `defaultWriteCapability` is gone.
- [ ] Named checks pass; `plans/README.md` updated.

## STOP conditions

- A non-negotiable rule in `AGENTS.md` must change.
- A check fails twice after a reasonable fix.
- Removing the env knob needs a destructive data operation.
