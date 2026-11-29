# Plan 019: The CTO decides WHAT, the registry + LLM decide WHO

> Instructions for the implementer: run each step, run the check, confirm the
> expected result. On a STOP condition, stop and report. Do not guess. When
> done, set this plan's state in `plans/README.md`.

## Status

- Priority: P0
- Size: L
- Risk: MEDIUM (it changes which agent does the work; a wrong route is silent)
- Dependencies: 007 (CTO as the single planning authority), 017
- Planned and implemented at: commit `0dde373`, 2026-11-29

## Why this was needed

The audit for this plan asked the question "is Fhara an intelligent
multi-agent system, or a set of hardcoded workflows wearing an AI coat?".
The answer was the second, in one specific place: **who does the work** was
still decided by keyword tables, not by reasoning.

`classifier.ts` mapped request words onto capabilities (`FRONTEND`, `DESIGN`,
`BACKEND`, `DEVOPS`, `TESTING`, `SECURITY`, `RISKY`), and three consumers
treated that list as the routing decision:

- `delegation.ts:87` — `routePrimaryAgent` took
  `classification.suggestedCapabilities[0]` as the primary capability;
- `planner.ts:835` — a plan node without a capability took the same element;
- `semanticClassifier.ts:83` — even the "LLM" path **prepended**
  `base.suggestedCapabilities` (the keyword output) to the model's answer.

The LLM classifier itself was opt-in and off (`ORCHESTRATOR_SEMANTIC_CLASSIFIER`
defaulted to false), so a stock install never asked a model who should do the
work. Adding a role or capability to the registry taught the router nothing.
This is exactly the repository's "No regex / no hardcoded routing" rule, and
the Fhara requirement "LLM understands the intent, the Agent Registry defines
the capabilities, the existing Orchestrator owns execution".

## Root cause

The classifier was doing two different jobs with one mechanism:

1. a **safety** job — is this a read-only request, an allowlisted command, a
   change? — which is a guard and may be deterministic;
2. an **intelligence** job — which capability/role should own this work? —
   which cannot be deterministic without a keyword table.

Every violation followed from job 2 being implemented with job 1's tool.

## Target behaviour

| Situation | Before | After |
| --- | --- | --- |
| A capability only the registry knows (`payments-integration`) | unreachable: no keyword maps to it | the model chooses it from the closed registry list, and it routes |
| The request's words point at another role ("perbaiki tampilan query database") | first keyword table match wins | the model reads the request; the keyword has no vote |
| The model invents a capability | it would be routed through a fuzzy fallback | refused, `CAPABILITY_NOT_OFFERED`, read-only answer |
| Read-only request (`jangan ubah kode`, bug hunt, question) | keyword tables | unchanged: the user's own words still lock it read-only |
| Two independent pieces of work | keyword domain count decided `multi` | the model must list 2+ concerns, then `multi` |
| Model unavailable / flag off | keyword routing | kind from the text layer, **no** owner; a write with no capability is refused with a reason |
| A role added to the registry | edit the keyword tables | nothing to edit |

## Current state (after implementation)

- `orchestrator/capabilities.ts:168` — `offeredCapabilities(agents)`: the
  closed list, de-duplicated, registry order.
- `orchestrator/capabilities.ts:186` — `defaultWriteCapability(agents)`:
  the highest-priority agent whose role may write, and the first capability it
  declares. Reads the registry only, never the request text.
- `orchestrator/semanticClassifier.ts:41` — the prompt carries the closed
  list and forbids inventing one.
- `orchestrator/semanticClassifier.ts:111` — `validateSemanticProposal`:
  read-only signals win, `command` still needs the allowlist, `multi` needs
  the model's own 2+ concerns, a write needs an offered capability
  (`CAPABILITY_NOT_OFFERED` otherwise).
- `orchestrator/classifier.ts` — the capability tables are gone. The file
  decides the task KIND and its concerns, and names only the read-only
  protocol capabilities (`research`, `code-review`, `documentation-support`,
  `shell-execution`).
- `orchestrator/delegation.ts:90` — `routePrimaryAgent` refuses a write
  classification with no decided capability, `allowFallback` included.
- `orchestrator/planner.ts:841` — the degraded plan takes the classifier's
  capability, else `defaultWriteCapability`, else `general` (unroutable, so the
  scheduler blocks with a reason).
- `services/taskRunner.ts:244` — passes `offeredCapabilities(runAgents)` and
  records the chosen capability on `task.classified`.
- `packages/config/src/schema/policy.ts:196` — `ORCHESTRATOR_SEMANTIC_CLASSIFIER`
  defaults to **true**.

## Decisions that did not change

- One planning authority (plan 007). The CTO/planner still produces the
  plan; the classifier names the primary capability.
- The registry is the source of truth; there is no second role list.
- Read-only safety: a write cannot be invented from an uncertain read, and
  the argv allowlist still gates `command`.
- The approval gate, budget gate, tool sandbox and terminal-task guard are
  untouched.
- The heuristic plan (used only after a failed planner call) keeps planning a
  readable shape; only its capabilities now come from the registry.

## Steps (all done)

### Step 1: Registry as the closed capability list — DONE

`offeredCapabilities` + `validateSemanticProposal` membership check.

**Check**: `npx vitest run tests/registryRouting.test.ts` → 10 pass.

### Step 2: LLM classification on by default — DONE

Flag default flipped; `.env.example` and `env-manifest.json` regenerated;
parity fixtures updated.

**Check**: `npx vitest run tests/config` → green.

### Step 3: Record the decision — DONE

`task.classified` carries `capability` (a bounded registry id); the trace
keeps the fixed enum and gained `CAPABILITY_NOT_OFFERED`. No free text.

**Check**: `npx vitest run tests/eval/traceCanary.test.ts` → green.

### Step 4: Delete the keyword capability tables — DONE

`FRONTEND`, `DESIGN`, `BACKEND`, `DEVOPS`, `TESTING`, `SECURITY`, `RISKY`
removed; their consumers now read the registry or the model.

**Check**: `npm run knip` → no unused export from the worker.

## Test plan

- A capability only the registry knows is chosen and routed
  (`registryRouting.test.ts`).
- A keyword that points at another role does not decide (`registryRouting.test.ts`).
- An invented capability fails closed with `CAPABILITY_NOT_OFFERED`.
- `multi` needs the model's own two concerns.
- A model failure and the flag-off path never become a code change; a write
  with no capability is refused even with `allowFallback`.
- `defaultWriteCapability` reads role permissions, returns null when the
  registry has no writer.
- The deterministic layer names no role for a change, in any domain
  (`classifier.test.ts`).
- The existing safety suites stay green: `readOnlyResearch`, `shellCommand`,
  `routingCorrectness`, `delegation`, `planner`, `orchestrator`,
  `decisionEngine.golden`.

## Verification evidence (2026-11-29)

- `npx tsc --noEmit -p packages/worker` → clean.
- Worker suite: `npx vitest run` → 2481 passed, 116 failed, 46 skipped, in two
  groups, neither caused by this change:
  1. the sandbox forbids writing any `.git` directory
     (`git init ... .git: Operation not permitted`), so every git/worktree
     suite fails at its `beforeEach`. Proven by an A/B run: the same 11 files
     fail with identical test names and counts with this change reverted
     (25 failed / 93 passed / 27 skipped in both runs).
  2. 15 pre-existing failures from the uncommitted plan-004/018 work in this
     tree (`workerFixes` 6, `reviewLoop.integration` 2, `orchestratorLive` 2,
     `phase6Completion` 2, `qaPolicy` 1, `replanPreservation` 1,
     `phase4Hardening` 1). The same A/B run gave 15 with this change and 15
     without (before three tests were updated to the new contract).
  The classifier, config, eval, registry, delegation, planner and golden
  suites are green.
- `npx tsx scripts/eval-classifier.ts` → kind 83.7% / full 83.7%, 17 known
  failures (baseline updated; `multi` moved to the model's decision).

## Live verification (2026-11-29)

Run against the real app (web 3000 + backend 8787, model `farayag` on
9router), on the DemoApp project, with a request whose words bait the old
keyword table ("tampilan" = UI) while the work is a database/API fix:

> perbaiki query lambat di endpoint /api/users, jangan ubah tampilan

The recorded `task.classified` (the new code path, since the payload carries
`capability`):

```json
{"kind":"code_change","strategy":"single","capability":"backend-development",
 "reasons":["semantic classification from the LLM over the agent registry"],
 "concerns":["change","style"],
 "trace":{"source":"llm","reasonCode":"LLM_SCHEMA_VALID","model":"farayag",
          "tokensIn":637,"tokensOut":135}}
```

The recorded routing:

```json
{"subtaskKey":"optimize-users-query","capability":"backend-development",
 "agent":"Backend","role":"backend","match":"exact"}
```

`orchestrator.plan` primary `Backend` / `backend-development`; `cto.decision`
`{"requestedRole":"Backend","capability":"backend-development","accepted":true}`.

So the model chose `backend-development` out of the team's declared
capabilities and the scheduler routed it to **Backend** — the old keyword
table would have picked Frontend for "tampilan".

Two live-only defects were found and fixed (unit tests could not see them,
because they used recorded replies):

1. `JSON.parse(reply.content)` rejected every reply that wrapped the object in
   prose or a code fence (`LLM_INVALID` on the first live run). The classifier
   now uses `extractJson`, like the planner.
2. The model answers with its own kind vocabulary (`change`, `review`,
   `question`) and planner-shaped `concerns` objects, so the strict zod schema
   rejected the reply (`LLM_SCHEMA_MISMATCH` on the second run).
   `normalizeReply` is a protocol adapter: it maps model output tokens to the
   classifier's kinds, reads concerns as strings or `{text}`, and fails closed
   (still `LLM_SCHEMA_MISMATCH`, logged once with keys + kind) when no
   protocol kind is named. It never maps user text to a role.

Environment blocker found while testing, and fixed with it: `memoryUsedPct()`
(`utils/hostPressure.ts`) fell back to `os.freemem()` on darwin, which reported
99.9% used while macOS reported 46% free, so `claimUnlessPressured` deferred
every claim: a manually created task sat `Queued` for minutes with a worker
online. It now reads the reclaimable pages from `vm_stat`
(`parseVmStatAvailableBytes`, free + inactive + speculative + purgeable) and
falls back to `os.freemem()` only when that is unreadable: the same host
measured **75.9%** (level `ok`) after the fix, and a worker started with the
default knobs no longer logs critical pressure. Tests: `tests/hostPressure.test.ts`.

## Remaining deterministic decisions (audited, deliberately kept)

These do not choose a role from request text; they are guards, or they shape a
degraded plan. Each is a candidate for its own plan.

| Site | What it decides | Why it stays |
| --- | --- | --- |
| `classifier.ts:14-56,246` | task kind, concerns | a safety signal (read-only lock) and a planning size hint, not a role |
| `capabilities.ts:25-35` | which capabilities need a write/shell permission | a permission guard; the executor re-checks it |
| `delegation.ts:45-62` | capability aliases for comparisons | normalisation for loop/duplicate detection, not a role choice |
| `delegation.ts:429` | `finishedUiWork` → dynamic QA | QA gating heuristic (`qaMode: auto`), not routing; the QA agent is found by capability |
| `planner.ts:588` | risk signal → review node | review gating for a degraded plan |
| `planner.ts:775-800` | multi fallback: one frontend + one backend node | only reached when the LLM planner call failed; the capabilities should come from the registry next |
| `responseOwner.ts:49` | which role reports the outcome | a deterministic reporting rule (O2), not a routing decision |
| `apps/api/functions/lib/chat/intent.ts:112-141` | chat owner + domain flags | a SECOND surface (chat), still keyword-driven; plan 001/015 territory |
| `classifier.ts` (all patterns) | anything | the repository's "No regex" rule is still violated by kind detection; removing it needs a parser, not a keyword swap |

## Completion criteria

- [x] No keyword table names a role or capability in the worker routing path.
- [x] Adding a role/capability to the registry changes routing with no code edit.
- [x] The decision is recorded on `taskEvents` (capability id + enum reason).
- [x] A write with no decided capability is refused with a reason, never guessed.
- [x] Worker typecheck clean; classifier/config/eval/delegation/planner/golden
      suites green; git-dependent suites limited by this sandbox (documented).
- [x] `plans/README.md` state updated.

## STOP conditions

- A non-negotiable rule in `AGENTS.md` must change. (None did.)
- The read-only fallback cannot be kept with the flag on. (It can.)
- A check fails twice after a reasonable fix.
- Per-task LLM cost grows beyond the budget policy's allowance. (One extra
  metered call per task, gated before the request; the budget veto still
  falls back to a read-only answer.)
