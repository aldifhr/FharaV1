# Plan 013: Conversation pick must not become a research task with source gates

> Run each step, run its check, confirm the expected result. On a STOP condition, stop and report.

## Status

- Priority: P1
- Size: M
- Risk: MEDIUM
- Dependencies: 007 (CTO authority)
- Planned at commit `8d112daf98`, 2026-11-28

## Why this is needed

The DemoApp run `run-saya-pilih-a-pesan-status-terpusat-20261128-1957.json` failed a one-line acknowledgement. "Saya pilih A: Pesan status terpusat" was not recognised as an option pick, so chat created a task; the worker's length-bounded text classifier called it `research`; the chat subtype `recommendation` was mapped to `research`; the plan got an `output:sources` gate that only accepts files/URLs; the replan kept the same gate; the task ended `failed`. No file was written, but 6 LLM calls, ~28k input tokens and 2 incidents were spent.

## Target behaviour

- An option pick in any language is answered in chat and never auto-creates a task.
- If a task is created anyway, the chat's semantic `recommendation`/`conversation` signal makes the worker produce a direct conversation reply.
- A conversation task never carries an `output:sources` acceptance gate — the only source is the user's own message.

## Current state

- `apps/api/functions/lib/chat/intent.ts:226` — `isOptionPick` is an English-only regex.
- `apps/api/functions/lib/prompts/chat.ts:45` — intent classifier prompt says nothing about option picks.
- `apps/api/functions/chat.ts:1120,1153-1157` — `isOptionPick` is computed before intent resolution; `resolveIntent` forces `ask`/`recommendation` only for that regex.
- `apps/api/functions/lib/planValidation.ts:140,156-226` — `conversation` uses the same read-only lock as research (source gates survive).
- `packages/worker/src/orchestrator/planningHint.ts:37-45` — `recommendation` maps to `research`; `hint.domain` is ignored.
- `packages/worker/src/prompts/planner.ts:168-183` — read-only block tells the planner to cite sources, including for conversation.
- `apps/api/functions/lib/subtaskContract.ts:365,403-410` — `output:sources` accepts only URLs / file paths.

## Decisions that must not change during execution

- No regex, word list, or role/intent keyword mapping is added. Role and intent stay with the LLM classifier and the live registry.
- `output:sources` keeps its strict file/URL semantics for research.
- The human approval gate, budget gate, terminal-status guard and tool sandbox are untouched.
- The deterministic classifier's temporary 32-char rule stays as-is; its known cross-language failure is tracked in the eval baseline, not tuned here.

## Steps

### Step 1: teach the intent classifier, not a word list

Add one semantic instruction to `buildIntentClassifierPrompt`: picking an offered alternative is `ask`/`recommendation`, never work, whatever the language.

**Check**: `npx --workspace=@fhara/api vitest run lib/chat/intentRoute.test.ts` → green.

### Step 2: let the semantic result decide the option pick

Add a pure `isOptionPickIntent` helper in `lib/chat/intent.ts` over `IntentResult`'s own enum fields; in `chat.ts`, after `resolveIntent`, promote `isOptionPick` when that helper is true. The existing regex remains only as the pre-intent fast path.

**Check**: add an Indonesian pick case to `chatOffer.test.ts` → green.

### Step 3: carry chat's semantic kind into the worker

Map `recommendation` → `conversation` in `KIND_OF_SUBTYPE` and fall back to `hint.domain === "conversation"` in `applyRoutingHint`. This is enum translation of the classifier's structured output, not text matching.

**Check**: `npx --workspace=@fhara/worker vitest run tests/planningHint.test.ts` → green.

### Step 4: conversation tasks get no source gate

In `planValidation.ts`, pass a `conversation` flag into `lockReadOnly`: write nodes become `analysis` and every `output:sources` gate is removed. Update the planner prompt so a conversation reply is not asked to cite sources.

**Check**: worker `planValidator.test.ts` asserts a conversation plan with an `output:sources` gate validates without it → green.

## Test plan

- Indonesian pick → `ask`/`recommendation` (semantic), never `workShaped`; no task.
- `hintedKind({ kind: "recommendation" })` → `conversation`; `applyRoutingHint` with base `research` → `conversation`.
- `validatePlan(raw, taskKind: "conversation")` drops `output:sources`; research keeps it (negative control).
- A write-shaped request with `recommendation` still stays `code_change` when chat said so (hard rule wins).

## Completion criteria

- Narrow typechecks for `@fhara/api` and `@fhara/worker` pass.
- Tests named in the steps pass.
- No new regex, word list, or role-name conditional.

## STOP conditions

- A non-negotiable rule in `AGENTS.md` would have to change.
- A check fails twice after a reasonable fix.
- The change needs work outside this repository.

## Completion note (2026-11-28)

- Narrow checks pass: `@fhara/api` `lib/chat/intentIndonesian.test.ts` + `intentRoute.test.ts` (24), `@fhara/worker` `planningHint.test.ts` + `planValidator.test.ts` + `planner.test.ts` (52), both narrow typechecks.
- The deterministic classifier's 32-char rule and `real-002` eval label are unchanged: with no chat hint that case still classifies as `research`. The fix uses chat's semantic signal, not a word list.
- Full suites were run and have unrelated pre-existing failures (143 API / 37 worker in modules this plan never touched: runtime compat, LLM key, golden fixtures, QA fix-owner). `pnpm run knip` likewise reports only pre-existing findings.
