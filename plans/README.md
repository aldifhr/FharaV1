# Implementation plans

This directory holds design plans and their state. `README.md` is the index.

Plans are for changes that touch a non-negotiable rule, a schema migration, the
orchestrator/planner contract, or more than one surface. Small fixes (copy,
dead code, a single-file bug) do not need a plan — fix them and report the
evidence. This directory is the backlog; a plan is a backlog item with an
execution order and a definition of done.

## Order and state

| Plan | Title | Priority | Size | Dependencies | State |
| --- | --- | --- | --- | --- | --- |
| 001 | [Chat role-assignment contract](001-chat-role-assignment-contract.md) | P1 | L | — | TODO (step 4 DONE 2026-11-27: role-choice fallback removed entirely; steps 1–3 remain) |
| 002 | [Worker capability resolution contract](002-worker-capability-resolution-contract.md) | P2 | M | 001 | DONE 2026-11-27 (one resolver, no regex, shell/write capability enforced at route) |
| 003 | [Structured handoff and mention contract](003-structured-handoff-and-mention-contract.md) | P1 | L | 001 | TODO (audit 2026-11-27: CTO/Lead prompts contradict structured handoff; 17/19 handoff tests fail at HEAD) |
| 004 | [Unowned-finding decision outcome](004-unowned-finding-decision-outcome.md) | P2 | M | — | IN PROGRESS 2026-11-28 (step 1 done: `BlockedKind`, `policy:blocked`, `orchestrator.blocked`; steps 2–3, the dead `pickQaFixOwner` and the second primary-agent pass, still open) |
| 005 | [Clear project activity](005-clear-project-activity.md) | P3 | S | — | DONE 2026-11-27 |
| 006 | [Runtime-aware capability discovery and Blocked outcome](006-runtime-capability-discovery.md) | P1 | L | 001, 002, 004 | IN PROGRESS 2026-11-27 (discovery module + terminal `blocked` + task badge done; per-agent live probe not wired) |
| 007 | [CTO as the single planning authority](007-cto-as-orchestrator.md) | P0 | L | 001, 003, 006 | IN PROGRESS 2026-11-28 (C1–C5, C7–C12, C14–C18 done incl. CTO-first chat routing; remaining: C13 runtime probe, C16 plan 003, test-debt cleanup) |
| 008 | [Reuse an approved apply snapshot](008-approval-snapshot-reuse.md) | P0 | M | — | DONE 2026-11-28 (no repeated approval card for the same file set) |
| 009 | [Host and origin guard for the local runtime API](009-local-runtime-api-host-guard.md) | P0 | M | — | IN PROGRESS 2026-11-28 (Host + write-origin guard wired in `packages/runtime/src/http/hostGuard.ts` and `server.ts`, with tests; `/local/storage` token and the optional UI secret still open) |
| 013 | [Conversation pick must not become a research task](013-conversation-pick-not-a-research-task.md) | P1 | M | 007 | DONE 2026-11-28 (semantic pick, conversation hint, no source gate; narrow tests + both typechecks pass) |
| 014 | [Orchestrator test warnings and subtask output contract](014-orchestest-verdict-and-output-contract.md) | P2 | S | — | DONE 2026-11-28 (degraded plan warns; expected output from subtask kind; web + worker tests and typechecks pass) |
| 015 | [Chat role, mention and intent correctness](015-chat-role-mention-intent.md) | P1 | L | 007, 013 | DONE 2026-11-28 (pick needs options evidence, ask subtype preserved, read-only mention redirected, handoff from steps, lifecycle intents parsed; narrow tests + typechecks pass; full API suite still has pre-existing failures) |
| 016 | [Completion honesty — gaps, structural QA and misleading pass](016-completion-honesty.md) | P1 | L | 007, 014 | DONE 2026-11-28 (named file/literal evidence, every gap blocks done, skipped code_change unmet, structural QA not sole evidence, verdict warning/gaps; typechecks + targeted tests pass; pre-existing suite failures remain) |
| 017 | [Keyword routing is the default intent and capability decision](017-registry-driven-intent-routing.md) | P1 | L | 007, 002 | DONE 2026-11-29 (plan 019: keyword capability tables deleted, flag default on, registry is the closed list, capability recorded; kind/concern regexes remain by design) |
| 018 | [A bare `src` scope must not make every critical finding unowned](018-bare-src-scope-fix-owner.md) | P2 | S | 004 | TODO (audit 2026-11-29: `pickFixOwner` skips the `src` scope at `ownership.ts:79` while the executor accepts it; with plan 004 merged, a critical finding on such a plan now blocks the task with `unowned_finding`) |
| 019 | [The CTO decides WHAT, the registry + LLM decide WHO](019-registry-driven-role-assignment.md) | P0 | L | 007, 017 | DONE 2026-11-29 (keyword capability tables deleted, registry closed list enforced, `CAPABILITY_NOT_OFFERED` fail-closed, flag on; worker typecheck + classifier/config/eval/delegation/planner/golden suites green, git suites blocked by the sandbox) |
| 020 | [The three flows whose suites are red](020-broken-test-flows-chat-tasks-orchestrator.md) | P0 | L | 004, 018, 019 | IN PROGRESS 2026-11-29 (harness fixed: `runtimeTest` registers the test's own source modules so `vi.mock` reaches the code under test; HTTP routes now served in the test runtime; query ties keep written order; `/task` is classified before dispatch and `tasks.createFromCommandRouted` routes a command with no chat turn — api 141 → 95 failing; chat fixtures that need the classifier's owner, worker 15 and shared 17 still open) |
| 021 | [The LLM decides WHAT and WHO, the system decides HOW](021-hybrid-orchestration-authority.md) | P0 | M | 007, 017, 019 | DONE 2026-11-29 (chat's `codeRoleForRequest`, the `via: "files"` owner, `writeOffer`'s file scorer, the intent fast path, the `deterministicWork` override and the Lead handoff are gone; api typecheck clean, 26/26 owner+writeOffer and 112/113 of the chat unit suites pass — the one failure is pre-existing) |
| 022 | [Durable command receipts and one event sink](022-command-receipts-and-event-sink.md) | P1 | M | 007, 019, 021 | DONE 2026-11-29 (task and delegation creation honour a namespaced `idempotencyKey`, so a replayed dispatch returns the row it already wrote; step 3 verified — `completeTask`, `recordDelegation`, `taskControl` and `createFromCommand` each commit state with its event/receipt in one mutation; `taskCommandReceipt.test.ts` 7/7 + api typecheck clean) |
| 023 | [The user approves a command, not a fixed argv list](023-user-approved-commands.md) | P0 | M | 007, 019, 021 | SUPERSEDED by 024 (the auto-approve list it introduced is gone; the approval row is the only gate) |
| 024 | [No hardcoded command list](024-no-hardcoded-command-list.md) | P0 | M | 023 | IN PROGRESS 2026-11-29 (`ALLOWED_ARGV`, `CHAT_ALLOWED_ARGV`, the classifier's literal match and the semantic downgrade are deleted; worker/api suites and typechecks not run here — no `pnpm`, no `_generated`) |
| 025 | [The task thread shows the run while it happens](025-live-task-processing.md) | P2 | S | 016, 022 | DONE 2026-11-29 (`executionView.liveSteps` reads the running node, the plan's progress and its newest tool/decision events; `TaskLiveActivity` renders them at the end of the thread and skips the query once the task is closed; `executionView.test.ts` 4/4, `liveSteps.test.mjs` 7/7, web + api typechecks clean) |
| 026 | [A QA failure nobody could own failed the whole task](026-qa-fix-owner-without-a-path.md) | P1 | S | 040, 018 | DONE 2026-11-29 (`pickPreferredFixOwner` answers a finding that names no file: the one UI implementer, else the implementer whose scope claims a changed file, with the loop's own fix nodes excluded; the `out_of_scope: vite.config.js` failures were the pre-`1a14f9d` literal scope check; `qaFixOwnership.test.ts` 6/6, fixOwner 19, qaPolicy, phase6Completion 2/2 and the golden snapshots green; the review loop's unowned finding is still open) |
| 027 | [No fallback owner for a conversation reply](027-no-fallback-conversation-owner.md) | P1 | M | 001, 019, 021 | DONE 2026-11-29 (conversation reply resolves only a hinted role or a registered docs owner; the arbitrary/non-CTO/CTO arms are gone and an unserved reply carries `unrouted:conversation-reply`, refused by the existing route check; `planningHint` + `architectureGate` 36/36 and worker typecheck pass; full worker suite still has 27 pre-existing failures in env-manifest, sandbox, git and MCP suites) |
| 028 | [No fallback routing or last-resort owner](028-no-fallback-routing.md) | P1 | L | 019, 027 | DONE 2026-11-29 (`allowFallback` knob, branch and `defaultWriteCapability` deleted; every `routeCapability` call is exact-capability only; env files regenerated with `pnpm run env:example`; worker typecheck clean and the 18-file targeted run 247/249 passed — the only two failures were generated-file drift, fixed by regeneration and re-run 22/22) |
| 029 | [A failed planner fails the task](029-no-degraded-plan.md) | P1 | L | 028, 021 | DONE 2026-11-29 (planner errors/validation failures/no CTO source now throw and the runner's existing `finishOnPlanningError` fails the task; no `createdBy:"fallback"` plan; `resolvePlannerFallback` and the team-member model-source last resort removed; worker 145/145 targeted tests + typecheck, API typecheck + plannerFallback/securityInvariants 12/12 pass; inert legacy worker fields remain until a separate cleanup) |
| 030 | [No guessed chat responder or canned reply](030-no-guessed-chat-responder.md) | P1 | L | 019, 021, 027 | REJECTED 2026-11-29 (attempted twice and reverted both times. Removing the CTO first-responder conflicts with plan 007 — the CTO is the single planning authority and chat's first responder. Second attempt kept the CTO for explicitly classified work and supplied whole-team participants, but the grounded repo-tool loop then hung: 5 `chatHandoffTools` tests timed out even at a 20 s test timeout. Baseline has assertion failures there too. Reverted cleanly; API + worker typechecks pass.) |
| 031 | [Fixed-workflow prompt architecture](031-fixed-workflow-prompt-architecture.md) | P1 | L | 007, 019, 028, 029 | IN PROGRESS 2026-11-29 (canonical prompts + Zod schemas + composer done; all 7 runtime role personas now carry the fixed-workflow section and `rolePrompts.data.ts` was regenerated — API typecheck clean, 23/23 worker prompt tests pass. Fail-closed output parser added and tested (25/25); 7 runtime personas carry the canonical rules. Runtime enforcement at parse points still deferred: current producers emit their own shapes, so the documented schemas cannot be applied without a producer contract change. Smoke 2026-11-29: chat `@Backend` answered by Backend; read-only Orchestrator-test task passed 5/5 checks, planner `cto`, 1 subtask exact match, Done. Stack was started and stopped by PID this session. Audit 2026-11-29: the appended Lead paragraph contradicts the Lead persona's own boundaries and names a planning step the worker does not have — see 033.) |
| 032 | [Bundle the architecture prompts for runtime](032-bundle-architecture-prompts.md) | P2 | S | 031 | DONE 2026-11-29 (`scripts/build-architecture-prompts.ts` + `npm run prompts:architecture` bundle the 12 markdown files into `prompts/architecture/data.ts`; `compose.ts` reads only the bundle and throws on a missing key; `architecturePrompts.test.ts` compares bundle with sources and asserts no `node:fs` import — 9/9 green, worker typecheck clean) |
| 033 | [One planning authority across the two prompt layers](033-prompt-layer-planning-authority.md) | P1 | M | 007, 019, 029, 031, 032 | DONE 2026-11-29 (all 7 shipped personas, `SYSTEM_PROMPT.md`, `CTO_ROLE_PROMPT.md` and `LEAD_ROLE_PROMPT.md` now state one authority — CTO plans, the planner is its subroutine, the scheduler executes; the "through Lead" / Lead-plans wording is gone from both layers and `rolePrompts.data.ts` was regenerated; `promptAuthority.test.ts` + `rolePromptsSource.test.ts` + `architecturePrompts.test.ts` 41/41, worker typecheck clean; API `subjectGuard`/`roles`/`fixedTeamSync` pass, `roleTemplates` and `ctoAnalysis` fail as before — both pre-existing) |

Allowed states: `TODO`, `IN PROGRESS`, `DONE`, `BLOCKED: <reason>`,
`REJECTED: <reason>`.

## Writing a plan

Copy the template below into `plans/NNN-short-title.md`, then add the row to the
table above. Write it against the live code: every claim about the current state
needs a `path:line`. If you cannot point at the line, you have not read the code
yet.

```markdown
# Plan NNN: Title

> Instructions for the implementer: run each step, run the check, confirm the
> expected result. On a STOP condition, stop and report. Do not guess. When
> done, set this plan's state in `plans/README.md`.

## Status

- Priority: P1 | P2 | P3
- Size: S | M | L
- Risk: LOW | MEDIUM | HIGH
- Dependencies: …
- Planned at: commit `<sha>`, `<date>`

## Why this is needed

The user problem, in one paragraph. No solution yet.

## Target behaviour

What a user can do after the change that they cannot do now. One table or list.

## Current state

`path:line` for every file the change touches, plus what exists today.

## Decisions that must not change during execution

The contract. Scope boundaries. What is explicitly out.

## Steps

### Step 1: …

What to change.

**Check**: `<command>` → expected result.

### Step 2: …

## Test plan

- The invariant each test protects.
- Negative cases (what must be refused).

## Completion criteria

A checklist, each item verifiable by a command or a file read.

## STOP conditions

- A non-negotiable rule in `AGENTS.md` must change.
- A schema change needs a destructive operation.
- A check fails twice after a reasonable fix.
- The change needs work outside this repository.
```

## Rules

- One plan per concern. Do not bundle "fix memory" and "add notifications".
- A plan never authorizes breaking a non-negotiable rule. If it needs one
  changed, the plan records the decision and the developer confirms it.
- Steps are ordered by dependency. Each step ends at a state where the repo
  still typechecks.
- The plan is finished when its completion criteria pass, not when the code is
  written.
