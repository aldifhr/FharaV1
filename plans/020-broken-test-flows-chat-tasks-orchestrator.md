# Plan 020: The three flows whose suites are red (project chat, task threads, orchestrator)

> Instructions for the implementer: run each step, run the check, confirm the
> expected result. On a STOP condition, stop and report. Do not guess. When
> done, set this plan's state in `plans/README.md`.

## Status

- Priority: P0
- Size: L
- Risk: MEDIUM (the fixes are in the request path of every chat and task)
- Dependencies: 004 (unowned finding), 018 (bare `src` scope), 019
- Planned at: the working tree of 2026-11-29 (uncommitted)

## Why this is needed

An audit run for "find bugs and fix them" found three suites red for reasons
that are not environmental, and they map onto exactly the three flows the user
named:

| Suite | Red | Flows it covers |
| --- | --- | --- |
| `apps/api/functions` | 141 tests | project chat (compose, route, reply, continue, stop, offers, handoff) |
| `packages/worker/tests` | 15 tests (7 files) | task threads (fix loops, QA, verify, review) and the orchestrator decision path |
| `packages/shared` | 21 tests (9 files) | labels, links, worktree/git helpers used by both of the above |

What was already fixed in this pass: `packages/shared/src/fharaMcpToolPresentation.ts`
(the `fhara-direct` server alias never matched, a bare `fhara_<tool>` name never
resolved, and a pre-rename `t3_<tool>` name lost its label). Its own suite is
green now (4/4).

## Current state

### A. Chat replies come back as the test stub — root cause proven

`apps/api/functions/lib/chat/llm.ts:144` returns `{ content: "[stub]" }` whenever
`process.env.VITEST` is set and the resolved config's `baseUrl` is
`http://localhost:0`. Every chat test that expects a scripted reply instead
stores `"[stub]"` as the agent message, so 141 api tests fail on content:

```
functions/chatContinue.test.ts:  content: "[stub]"   (expected the scripted reply)
```

**Root cause proven:** the api test harness does not execute the source
modules the test mocks. `packages/runtime/src/compat/test.ts:13` registers the
function code from the prebuilt bundle `packages/runtime/dist/functions.mjs`
(`scripts/build-functions.mjs:20-30`), so `vi.mock("./lib/chat/llm")` cannot
reach the code under test: the bundle carries its own copy of the module, with
the real `resolveConfigFromProviders` (no provider in a test -> `localhost:0`)
and therefore the `[stub]` short-circuit. Every chat test that scripts replies
through a mock sees `[stub]` instead, which is why the api suite is red
(the 92 files that pass are the ones that need no mock).

### B. Worker fix loops are specified against the old ownership rule

15 tests in `workerFixes` (6), `reviewLoop.integration` (2), `orchestratorLive`
(2), `phase6Completion` (2), `qaPolicy`, `replanPreservation`,
`phase4Hardening` expect a `fix_*` subtask to be spawned, or expect
`ownerForFix`/`pickQaFixOwner` to prefer the implementer when findings carry no
file path. The code now refuses (plan 004/018): `ownership.ts:85` returns
undefined when no finding has a path; `ownership.ts:108` allows only one generic
`src` owner; `decisionEngine/fixOwner.ts:92` blocks as `unowned` when nobody is
found. `tests/decisionEngine.fixOwner.test.ts:121,158,187` pins the new rule —
so the two files disagree with each other, not with the product.

### C. Shared fixtures still carry the pre-rename names

21 tests in `packages/shared` expect the lifted FharaV2 strings: `t3tools/fhara`
in `git.test.ts`, `t3-context://` in `composerContextReferences.test.ts`,
`t3`/`.t3` home paths in `devHome.test.ts`, and a `fhara`/`t3` temporary branch
prefix in `git.test.ts`.

### D. Guards and dead code

- `scripts/code-budget.mjs` fails on `functions/chat.ts` (1611 > 1527),
  `functions/schema.ts` (2239 > 2236) and `orchestrator/planner.ts` (854 > 818).
- `knip` lists four unused files: `apps/web/components/chat/StatusLine.tsx`,
  `apps/web/lib/runtime.tsx`, `packages/runtime/scripts/rewrite-imports.mjs`,
  `packages/worker/src/governance/pastWorkSearch.ts`.

## Decisions that must not change

- One planning authority (CTO/planner); the classifier names the primary
  capability only (plan 019).
- Plan 004: an unowned severe finding never becomes COMPLETE. The fix must keep
  the "nobody provably owns it → block with a reason" path.
- Plan 018: the longest scope wins; a generic `src` scope is a last resort and
  never claims a file it does not cover.
- No regex in new parsing code; no test may be deleted or weakened to go green.

## Steps

### Step 1: Prove where the chat reply bypasses the mock — DONE

`compat/test.ts:13` runs `dist/functions.mjs`; the test's `vi.mock` has no
effect on it (see "Current state"). The bundle is also gitignored, so its age
depends on the last `npx runtime dev` / `codegen:offline` run.

### Step 2: Run functions from source in the local test harness

`compat/test.ts` should prefer the **source** modules of
`apps/api/functions/*.ts` (loaded through Vite's module graph, so `vi.mock`
intercepts them) and fall back to `dist/functions.mjs` only when they are not
available. Keep the executor untouched: register the source namespaces once per
process, before the first `execute`.

- `import.meta.glob("../../../../apps/api/functions/*.ts", { eager: true })`
  needs Vite to process this file: add `@fhara/runtime` to the api vitest
  config's inlined deps, and give `packages/runtime` the Vite client types (or a
  small `import.meta.glob` declaration) so the package still typechecks.
- Skip the same files `scripts/build-functions.mjs` skips, and map the file name
  to the module key (basename without `.ts`).
- Cost: loading every function once per test process. Measure the api suite; if
  it is too slow, load a module lazily on first `functionPath(reference)` and
  register it then (the executor is async, so this is still a harness-only
  change).

**Attempted 2026-11-29, reverted — two wiring gaps found:**

1. An **eager** glob also imports `crons.ts` and `schema.ts`; `crons.ts` calls
   `crons.interval(...)` at module scope and fails outside the real runtime
   (`TypeError: crons.interval is not a function`). A **lazy** glob that skips
   them is the way in.
2. With the lazy glob the mock DID reach the code under test (the reply was no
   longer `[stub]`), but the chat action then stored **zero** agent messages
   for every case (`expected [] to have length 1`). So the source graph still
   needs the resolution the esbuild build does for the bundle
   (`_generated/server` → `packages/runtime/src/runtime/server.ts`, see
   `scripts/build-functions.mjs:44-58`) before the action behaves like the
   bundle does. That alias is the next step; until it is in place, the harness
   change makes the suite worse, not better.

**Check**: `npx vitest run functions/chatContinue.test.ts functions/chatHandoffTools.test.ts functions/chatNightE2e.test.ts`
→ green; then the whole api suite reports only the pre-existing, listed
failures.

### Step 3: Settle the fix-owner contract in the 7 worker files

For each red test, decide with the plan-004/018 rules:

- findings with a path → the longest matching scope owns it (unchanged);
- findings with no path and exactly one *preferred* implementer (QA's UI
  preference) → that implementer owns it, because there is nothing to guess;
- otherwise → `unowned` and the loop blocks (the current behaviour).

Then update the stale fixtures (a write outside the declared scope, e.g.
`implement.txt` under `allowedPaths: ["src/lib"]`, is not a valid scenario) and
keep `decisionEngine.fixOwner.test.ts` as the contract.

**Check**: the 7 files green; `tests/decisionEngine.fixOwner.test.ts` and
`tests/decisionEngine.golden.test.ts` unchanged and green.

### Step 4: Rename the shared fixtures

Update the expected strings to this tree's names (fhara, not t3), keep the t3
compatibility cases that the code deliberately supports, and keep the branch
prefix rule that the worker actually creates (`fhara/<id>/<slug>`).

**Check**: `npx vitest run` in `packages/shared` → green.

### Step 5: Guards and dead files

Delete the four unused files after confirming nothing imports them; split
`chat.ts`/`schema.ts`/`planner.ts` only along a real responsibility boundary
(the size guard exists to force that), then `npm run check:budget -- --update`
for the entries that genuinely improved.

**Check**: `node scripts/code-budget.mjs` and `npm run knip` → clean.

## Test plan

- The chat reply seam: a test that asserts the mocked completion is used.
- The fix owner: one case per row of the ownership table above (path, no path +
  one preferred implementer, ambiguous, unrestricted single node).
- The shared names: one case per compatibility form (old server alias, old tool
  prefix, bare key).
- No assertion may be relaxed to pass; a fixture that describes an impossible
  workspace (a write outside the plan's scope) is corrected, not deleted.

## Completion criteria

- [ ] `apps/api` suite: only failures that are listed and explained.
- [ ] `packages/worker` suite: the 7 files green, golden snapshots unchanged.
- [ ] `packages/shared` suite: green.
- [ ] `node scripts/code-budget.mjs` and `npm run knip` clean.
- [ ] `plans/README.md` state updated.

## STOP conditions

- A non-negotiable rule in `AGENTS.md` must change.
- A fix would auto-approve, bypass the budget gate, or widen the sandbox.
- A test can only pass by deleting or weakening an assertion about plan 004's
  "unowned finding never completes".
- The chat seam cannot be fixed without changing the wire protocol.

## Progress: the api harness (2026-11-29)

The root cause of the 141 red api tests was `packages/runtime/src/compat/test.ts`:
`runtimeTest` ignored the module map a test passes and always registered the
prebuilt `packages/runtime/dist/functions.mjs`, so `vi.mock("./lib/chat/llm")`
never reached the code under test and every chat reply was the `[stub]` from
`lib/chat/llm.ts:144`.

Fixed in `runtimeTest`:

- the test's own `import.meta.glob` map is loaded and registered, with keys
  mapped to registry paths (`./lib/chat/startTask.ts` → `lib/chat/startTask`);
- test files in the same glob are skipped (importing one runs its `describe`,
  which the runtime rejects outside the collector);
- `./crons.ts` is skipped (it registers cron jobs through the deployed runtime,
  which the local executor does not provide — the bundle excludes it too) and a
  module that throws at import is logged and skipped;
- the bundle stays the fallback when a test passes no map.

Evidence: api suite `137 failed / 1350 passed` (was 141 failing). The failures
are now real, not stubs: a mock factory must export what the source module
imports (`cheapestChatConfig` was missing from the 15 files that mock
`./lib/chat/llm`; those are patched), and the chat-flow assertions need the
router mock to return an `owner`, otherwise the pool is empty
(`resolveTaskAssignees` returns "no narrowing" and the task gets no assignees).

Next steps, in order:

1. Run each failing api file, add the missing export to its mock factory one by
   one (mechanical, one line each).
2. Give the chat-flow mocks a routing `owner` (`{role, kind, files,
   confidence}`) so `routedOwners` has something to route.
3. Then the worker 15 (needs the ownership direction decided) and the shared 17
   (5 are the sandbox's `EPERM` on `.git`, 12 are fixture semantics).

## Progress: requests, ordering and command routing (2026-11-29, second pass)

Four root causes, each one fix for a whole class of failures. api suite:
`131 failed / 1356 passed` → `95 failed / 1393 passed`.

1. **HTTP routes were never served in the test runtime.** `http.ts` calls
   `httpRouter().route(...)`, which `compat/server.ts` did not implement, so the
   module threw at import (`http.route is not a function`) and `api.fetch`
   threw "HTTP actions are not supported". Webhook, scheduled-hook, PR-feedback
   and issue-intake suites all test through `api.fetch`.
   `httpRouter` now records routes (`registeredHttpRoutes`,
   `matchHttpRoute`: exact path, then the longest prefix), `LocalExecutor.runHttp`
   unwraps the `httpAction` marker and calls the handler with a real `Request`,
   and `runtimeTest.fetch` dispatches through them (404 for no route).

2. **A query's tie-break was a random id.** `queryBuilder` sorted by
   `_creationTime`, then by `_id` (a uuid): two rows written in the same
   millisecond came back in an arbitrary order, so a chat history could swap
   two turns (a frozen test clock makes every row the same millisecond).
   `db.all` now reads in written order (`ORDER BY rowid`) and the query
   tie-breaks on that position. This alone fixed the `'gas' after the offer`
   paths and two `chatWriteOffer` cases.

3. **`/task …` was dispatched before anyone classified it.** The explicit
   command and go-reply branches returned before `resolveIntent`, so the task
   never carried the classifier's owner or hint. The classifier now runs first
   and its route is passed into `dispatchTaskFromChat`.

4. **A command with no chat turn had no routing at all.** The TaskBoard and the
   web's `/task` call `tasks.createFromCommand` directly, and the mutation must
   not call the LLM (a mutation runs inside the database write transaction).
   New action `tasks.createFromCommandRouted` runs the same classifier
   (`lib/chat/commandRouting.ts`), builds the hint with `hintForCommand` /
   `routedOwners`, and delegates to the mutation, which stays the one writer.
   `TaskBoard` now calls it.

Also: `decisionTrace.ts` imports `../utils/textMatch` (relative) so the api
suite, which imports the module for its rows, can resolve it without the
worker's `@/` alias.

Fixtures corrected to the plan 021 contract (no assertion relaxed, none
deleted): the classifier mock in `chatWriteOffer.test.ts` and
`taskCreationPaths.test.ts` now returns the structured `owner` and the work
intent a write request has; `taskCreationPaths` calls the routed action for the
two paths that have no chat turn. Both files' subjects are unchanged.

Still open (95):

- `chatHandoffTools` (16) and the other chat suites (18): each fixture needs
  the classifier's `owner` for its message, and a case that expects the CTO's
  prose `@mention` to be a handoff now conflicts with plan 021's
  schema-validated handoff (the CTO's structured reply must be mocked); the
  "CTO decision" system line is a product decision, not a mock gap.
- `chatWriteOffer`'s un-mentioned case: same conflict (one test).
- MCP, audit log, history paging, opencode provider, org intel, workload,
  project cascade, reviewer observer, auto-merge, calibration, provider hold,
  issue intake, pull requests, role templates, repo readiness, memory recall,
  context isolation, `ctoAnalysis`, `toolCallText`, `explicitTask`,
  `projectTeam`: independent behaviours, not yet triaged one by one.
- The worker 15 (needs the ownership direction) and the shared 17 (5 are the
  sandbox's `EPERM` on `.git`, 12 are fixture semantics).
