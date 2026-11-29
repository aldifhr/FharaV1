# Plan 021: The LLM decides WHAT and WHO, the system decides HOW

> Instructions for the implementer: run each step, run the check, confirm the
> expected result. On a STOP condition, stop and report. Do not guess. When
> done, set this plan's state in `plans/README.md`.

## Status

- Priority: P0
- Size: M
- Risk: MEDIUM (it changes which role a chat reply hands work to, and when a
  chat message becomes a task)
- Dependencies: 007 (CTO as the single planning authority), 017, 019
- Planned and implemented at: working tree on top of commit `0dde373`,
  2026-11-29

## Why this was needed

The user asked for a hybrid orchestration architecture: **the LLM decides
WHAT and WHO, the system decides HOW**; the CTO is the single orchestrator and
answers a simple question without creating a task; the Lead plans and
clarifies but never dispatches; no keyword table or regex is the primary
intent/role mechanism; no second routing path.

Plan 019 fixed the worker half of that (capability/role from the LLM over the
agent registry, no keyword capability tables). The chat half still had four
places where a regular expression decided intent or ownership, and one place
where a reply other than the CTO's could assign work.

## Audit: what decided WHAT and WHO before this plan

The good half, already in place and kept:

- `apps/api/functions/lib/chat/classify.ts` — `classifyIntent` asks the model
  for one JSON object; `parseIntentResult` (`lib/chat/intent.ts:182`) validates
  it against closed enums and fails closed to `ask`.
- `lib/chat/routingClassification.ts:35` — `parseRoutingClassification` accepts
  only a live `RoleKey` from `lib/roles.ts`, and `actionableRouting` (line 52)
  drops a route under `ROUTING_MIN_CONFIDENCE`.
- `lib/chat/owner.ts` — the previous responder, then the validated route, then
  the CTO.
- The worker: `semanticClassifier.ts` + `capabilities.ts` (plan 019).

The violations this plan removed:

| # | Where | What a regex decided |
| --- | --- | --- |
| 1 | `lib/chat/intent.ts:577` `codeRoleForRequest` | The role a write request belongs to, from file extensions (`FRONTEND_FILE`/`BACKEND_FILE`) and word lists (`FRONTEND_WORDS`/`BACKEND_WORDS`) |
| 2 | `lib/chat/owner.ts:73-75` | The chat owner, from a file name in the message (`via: "files"`); reachable only on a team with no CTO, since `chat.ts:1238` sends every unmentioned message to the CTO first |
| 3 | `lib/chat/writeOffer.ts:58-59` | The Create task assignee and hint role, from the same file/word scorer |
| 4 | `chat.ts:274` | **Intent itself**: `classifyChatIntent(...).kind === "task"` returned before the LLM was ever asked |
| 5 | `chat.ts:1203-1207` | Whether a message was work at all (`deterministicWork`, `writeRequest`) — a second authority over the LLM's intent, feeding `shouldAutoCreateTask` |
| 6 | `lib/chat/startTask.ts:149` | Whether an @mentioned read-only role was redirected to a writer (a role assignment inside task creation) |
| 7 | `chat.ts:1496` | **WHO assigns**: a Lead reply was parsed for a structured handoff exactly like the CTO's |

## Target behaviour

| Situation | Before | After |
| --- | --- | --- |
| "buatkan file ultimate.html", classifier route = Frontend | offer assigned by the `.html` extension | offer assigned to Frontend because the validated route said Frontend |
| the same message, classifier route = null | offer assigned by the file extension | offer names nobody; the CTO decides the owner in the task |
| "ubah ultimate.html", team has no CTO | owner picked from the file extension | CTO rule falls through to any teammate; no file-name guess |
| a change request the model reads as `ask` | regex overrode it: task created | no task; the reply offers Create task and the button starts it |
| a question the model reads as `task` | question shape overrode it | `hasAskShape` still guards it (a question never becomes a task) |
| a Lead reply listing `@Frontend` | Lead could hand off, like the CTO | only the CTO assigns; Lead scopes and clarifies |
| a read-only @mention on a task | keyword classifier decided if it is redirected | a task is work by construction: it is redirected |

## Current state (after implementation)

- `apps/api/functions/lib/chat/intent.ts` — `codeRoleForRequest` and its four
  regex tables are gone; the comment at the end of the write-request section
  records why they must not come back. `wantsCodeInChat` (line 563) and the
  offer/brief helpers are unchanged.
- `apps/api/functions/lib/chat/owner.ts:29` — the `via` union no longer has
  `"files"`; `resolveChatOwner` (line 36) is previous responder → validated
  route → CTO → fallback (`line 75`).
- `apps/api/functions/lib/chat/writeOffer.ts:66-73` — the assignee comes from
  `opts.route.role` through `resolveRoleKey`, and only when that role may write
  files (a CTO/Lead/QA/Designer route names nobody); an @mentioned writing
  speaker still takes its own request. `planWriteOffer`'s `route` gained `role`.
- `apps/api/functions/chat.ts:232` — `resolveIntent` keeps only the
  deterministic guards (`hasAskShape`: explicit "no task", question/advice/
  confirmation shape) plus option pick, paste and run command; the change-verb
  short-circuit at the old line 274 is gone, so the model answers intent for
  every other message.
- `apps/api/functions/chat.ts:1201` — `workShaped` is the LLM's `taskIntent.kind`
  (or a run request), minus option picks and read-only audits; it is the single
  input to `shouldAutoCreateTask`, `needsWriter` (line 1518) and `requireRead`
  (line 1438).
- `apps/api/functions/chat.ts:1236-1248` — `routeInfo` carries the validated
  route's `role`, `kind` and first file, even on the CTO-first path, so the
  offer's assignee and hint come from the classifier, not from the text.
  `chat.ts:1368` passes it to `planWriteOffer`.
- `apps/api/functions/chat.ts:1497` — only the CTO's reply is parsed for a
  structured handoff.
- `apps/api/functions/lib/chat/startTask.ts:151` — a request that reached task
  creation is work by construction, so a read-only @mention is redirected to a
  writer without a keyword test.

## Decisions that must not change

- The worker keeps one planning authority (the CTO) and one planner; this plan
  adds no second planner and no second orchestrator.
- Approval, budget, sandbox and task-lifecycle guards are untouched.
- A question never becomes a task: `hasAskShape` and the explicit "do not
  create a task" negation still win over the model.
- A path outside the repository is still refused before a task exists
  (`targetsOutsideRepo`).
- No test is deleted or weakened; the two assertions that pinned the old
  file-name routing were rewritten to the new contract.

## Known limitations (deliberate, and what they would need)

- **The personal (no-project) chat lane** still asks the keyword classifier
  whether a reply may offer a task (`chat.ts:992`). That lane never calls the
  intent model at all; fixing it means paying for one classification call per
  personal message, which is a product decision, not a refactor.
- **Read-only kind, concern and command detection stays deterministic**
  (`orchestrator/classifier.ts`, `lib/chat/intent.ts`): "is this read-only?",
  "is this command on the allowlist?", "which files does the request name?".
  These are guards and parsers, not routing; replacing them needs a parser, not
  a prompt (same conclusion as plan 019).
- **`hasAskShape` is still a shape list.** It can only downgrade a model's
  `task` to `ask`, never upgrade, so it cannot route work to a role; it is kept
  as the guard against a task created for a question.
- **The API test harness still loads the esbuild bundle**
  (`packages/runtime/src/compat/test.ts:13`), so the chat action's own tests
  cannot see these changes (plan 020). The pure unit tests can.
- The domain flags `frontend/backend/testing/security` that
  `classifyChatIntent` computes (`chat.ts:1165`) are spread into `taskIntent`
  but no prompt reads them; they are dead weight, not a routing path.

## Test plan

- `apps/api/functions/lib/chat/owner.test.ts` — the validated route picks the
  owner; a named file does not; the route beats keyword bait; the CTO answers
  when there is no route; previous responder still wins.
- `apps/api/functions/lib/chat/writeOffer.test.ts` — the assignee comes from
  `route.role` when that role writes files, a read-only route (QA, the CTO) and
  a missing route name nobody (the offer still carries the files it named on the
  hint).
- `apps/api/functions/lib/chat/chatOffer.test.ts`,
  `lib/chat/intentIndonesian.test.ts`, `functions/chatIntent.test.ts`,
  `lib/chat/autoTask.test.ts`, `lib/chat/explicitTask.test.ts` — unchanged
  contracts around the offer, the intent kinds and auto-create.

## Verification (this pass)

```
cd apps/api
npx tsc --noEmit -p functions/tsconfig.json
  → clean
npx vitest run functions/lib/chat/owner.test.ts functions/lib/chat/writeOffer.test.ts \
    functions/lib/chat/chatOffer.test.ts functions/lib/chat/autoTask.test.ts \
    functions/lib/chat/explicitTask.test.ts functions/lib/chat/intentIndonesian.test.ts \
    functions/chatIntent.test.ts
  → 113 tests, 112 passed, 1 failed
```

The one failure is `functions/lib/chat/explicitTask.test.ts:82`
(`findOfferedTask` finding an earlier CTO plan reply). It is pre-existing: the
only change to `lib/chat/intent.ts` in this pass is the deletion of
`codeRoleForRequest` and its regex tables, and `findOfferedTask` is untouched
(confirmed with `git diff`).

Not verified, because nothing in this environment runs the bundled action:

- the chat action end to end (the bundle harness of plan 020);
- the live route → task assignee path (`apps/api` suite is red on `[stub]`
  replies, plan 020).

## Acceptance criteria for the whole architecture (verified 2026-11-29)

Plan 019 owns the worker half, this plan the chat half. What the criteria map
to today, and whether this pass verified it:

| Criterion | Implementation | Verified here |
| --- | --- | --- |
| The CTO answers an ordinary question without a task | `chat.ts:1201` (`workShaped` = the LLM's `taskIntent.kind`), `lib/chat/autoTask.ts:19` | yes: `lib/chat/autoTask.test.ts`, `owner.test.ts`, worker `tests/ctoFirstQuestions.test.ts` 6/6 |
| A complex request starts the right work | `orchestrator/semanticClassifier.ts`, `services/taskRunner.ts:249` | yes: `tests/registryRouting.test.ts`, `tests/classifier.test.ts` green |
| The chosen agent fits the work | `orchestrator/capabilities.ts:168` (`offeredCapabilities`), `delegation.ts:90` (`CAPABILITY_NOT_OFFERED`) | yes: `tests/registryRouting.test.ts` 10/10 |
| The Lead does not take over | `chat.ts:1497` (only the CTO handoff), Lead is read-only (`lib/roles.ts:151`), no Lead path in `planner.ts`/`dagScheduler.ts` | yes: code read + `owner.test.ts` |
| One orchestration, no second planner | `planner.ts` (one planner), `dagScheduler.ts` (one scheduler); `responseOwner.ts` derives the *reporting* role from the finished plan, deterministic by design | yes: file headers + grep |
| Different work, different agent order | the DAG comes from the plan (`planner.ts`, `decisionEngine/`), executed by `dagScheduler.ts` | yes: `tests/dagScheduler.test.ts`, `tests/decisionEngine.*` green in the full run |
| No duplicate task for the same command | `lib/chat/startTask.ts:70` (same command + non-terminal task → not dispatched) | code read only |
| No infinite delegation / repeated QA with no change | `services/runner/reviewLoop.ts:82` (`ORCHESTRATOR_MAX_REVIEW_ITERATIONS`), `policy.ts:400` (`ORCHESTRATOR_QA_MAX_FIX_ITERATIONS`) | code read; `reviewLoop.integration` is red on the stale ownership spec (plan 020) |
| Task status stays consistent | terminal guard `apps/api/functions/orchestration.ts:1441`, `:1578` | code read, not re-run |
| QA checks real acceptance criteria | `services/runner/acceptance.ts` (gates from `lib/subtaskContract.ts`) + `evaluator.ts` | code read; `qaPolicy` red on the stale spec |
| Not done on an agent's claim | `services/runner/settleCompleted.ts:30` follows the evaluator verdict (failed/inconclusive → failed) | code read; `phase6Completion` 2 red on the stale spec |
| Failure handled by controlled retry/replan | `decisionEngine/retry.ts`, `decisionEngine/replan.ts` | yes: `tests/decisionEngine.*`, `tests/phase4HardeningRecovery.test.ts` green |
| No keyword/regex as the primary intent or role mechanism | this plan + plan 019 | yes: code read + `registryRouting.test.ts`, `owner.test.ts`, `writeOffer.test.ts` |
| No conflict between the LLM decision and the controller | `validateSemanticProposal` + `decisionTrace.ts` reason codes (`CAPABILITY_NOT_OFFERED`, `LLM_SCHEMA_MISMATCH`, `VALIDATOR_OVERRIDE`) | yes: `tests/registryRouting.test.ts`, `tests/eval/semanticClassifier.test.ts` |

The three red suites above are the pre-existing ownership-contract contradiction
of plan 020 (15 worker tests), not this plan's change: the same 15 fail with and
without it.

## STOP conditions

- A change here needs a second orchestrator or a second planner.
- A keyword table would have to come back as the primary intent/role decision.
- An approval, budget or sandbox guard would have to be relaxed.
