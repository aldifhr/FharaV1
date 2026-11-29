# Plan 030: No guessed chat responder or canned reply

> Instructions for the implementer: run each step, run the check, confirm the
> expected result. On a STOP condition, stop and report. Do not guess. When
> done, set this plan's state in `plans/README.md`.

## Status

- State: REJECTED 2026-11-29 — implemented twice, reverted both times.
  Removing the no-mention CTO first-responder contradicts plan 007 (the CTO is
  the single planning authority and chat's first responder). The first attempt
  broke 36 chat tests including Create-task offers. The second attempt kept the
  CTO for explicitly classified work and let the whole team participate, but
  the grounded repo-tool loop hung: five `chatHandoffTools` tests timed out
  even with `--testTimeout=20000`. Reverted cleanly; API + worker typechecks
  pass. The user-visible "Sent to CTO" line describes the CTO planning/answering,
  not executing; rolePolicy already denies CTO writes at execution time.
- Priority: P1
- Size: L
- Risk: HIGH (changes what a no-mention chat message does)
- Dependencies: 019, 021, 027
- Planned at: commit `191b857c2b`, 2026-11-29

## Why this is needed

A chat message with no `@mention` is routed to the CTO, and when no role can be
resolved the system guesses one (General → Researcher → Support → first
non-CTO). When an LLM call yields only tool calls or no text, the UI shows a
canned sentence instead of reporting that no answer was produced. Both are
silent guesses. The user asked to remove them: a message with no resolved owner
or no answer must say so explicitly, not invent a responder or a reply.

## Target behaviour

| Situation | Before | After |
| --- | --- | --- |
| No `@mention`, orchestrator enabled | `Sent to CTO`, CTO answers directly | no CTO auto-address; message stays unanswered with an explicit "no owner resolved" system line |
| No validated owner | chooser picks General/Researcher/Support/first non-CTO | no owner, no send; visible reason |
| Tool-call-only / no-answer LLM reply | canned fallback sentence | explicit failure system line ("no answer produced"), no invented prose |

## Current state

- `apps/api/functions/chat.ts:1261-1286` — no-mention + orchestrator ⇒
  `routed = orchestrator`, `:1273` emits `Sent to CTO`; `:1288-1321` CTO-owner path;
  `:1356` final `responders`.
- `apps/api/functions/lib/chat/team.ts:35-47` `pickConversationalAgent` and
  `apps/api/functions/conversations.ts:62-70` second chooser.
- `apps/api/functions/lib/chat/owner.ts:33-36,52-83` `fallbackOwner` and CTO default.
- `apps/api/functions/lib/prompts/roles/CTO.md:21` first-responder instruction
  (bundled in `lib/prompts/rolePrompts.data.ts:5`);
  `lib/prompts/chat.ts:574` "answer directly …" guidance; `chat.ts:1596-1605`
  `CTO decision: answer directly` system line.
- Reply text: `lib/chat/toolCallText.ts:350-351` `NO_TOOLS_RETRY_LINE`,
  `:360-365` `noToolsFallback`, `:367-372` `toolBudgetFallback`,
  `:374-383` `noAnswerFallback`, `:390-396` `resolveNoToolsReply`; used at
  `chat.ts:777-778,913-916`. Other canned text: `lib/chat/continueReply.ts:130-134`,
  `lib/conversationShape.ts:88-94`.
- Tests: `chatIntent.test.ts:52-62,194-211`, `conversations.test.ts:278-291`,
  `lib/chat/owner.test.ts:32-44,74-83`, `chatQuote.test.ts:152`,
  `chatHandoffTools.test.ts:315,332,383,405-411`, `chatWriteOffer.test.ts:198`,
  `lib/chat/toolCallText.test.ts:99-107`, `chatToolLeak.test.ts:118-140`.
- `routingClassification.ts:52-55` fails closed already — keep it.

## Decisions that must not change during execution

- The CTO remains the single planning authority for tasks; this plan changes
  only who is addressed in chat. No regex, keyword table or hardcoded role map
  may replace the removed chooser.
- The pre-call budget gate and the approval gate stay.
- Observability uses the existing System-line / `taskEvents` path.
- The `role_choice` schema literal stays for stored rows (additive/reversible).

## Steps

### Step 1: Remove the chooser and fallback owner

Delete `pickConversationalAgent` and the second chooser; make `owner` return
`null` when no explicit mention or validated owner exists. The chat emits one
explicit system line naming the missing owner and sends to nobody.

**Check**: `npx --workspace=@fhara/api vitest run runtime/lib/chat/owner.test.ts runtime/chatIntent.test.ts runtime/conversations.test.ts` → green.

### Step 2: Stop auto-addressing the CTO

Remove the no-mention→orchestrator branch at `chat.ts:1261-1286`. Remove the
CTO first-responder and "answer directly" instructions from the prompts and the
trace line. A structured handoff from an explicitly addressed agent still works.

**Check**: `npx --workspace=@fhara/api vitest run runtime/chatQuote.test.ts runtime/chatHandoffTools.test.ts runtime/chatWriteOffer.test.ts` → green; API typecheck clean.

### Step 3: Replace canned replies with an explicit failure line

Delete `noToolsFallback`, `toolBudgetFallback`, `noAnswerFallback` and the
retry line; emit one system line with the reason when the LLM produced no
answer. Keep the budget gate that decides when to stop calling.

**Check**: `npx --workspace=@fhara/api vitest run runtime/lib/chat/toolCallText.test.ts runtime/chatToolLeak.test.ts runtime/chatHandoffTools.test.ts` → green; add a case for `toolBudgetFallback`, which has no test today.

### Step 4: Web copy and drift

Update the bundled role prompts and any UI copy that still claims the CTO
answers first; run the prompt-source drift test.

**Check**: `pnpm --filter @fhara/worker exec vitest run tests/rolePromptsSource.test.ts` and `pnpm --filter @fhara/web run typecheck` → clean.

## Test plan

- No-mention message with no owner: no `Sent to` line, explicit reason, no responder.
- Explicit `@Backend`: still routed to Backend.
- Tool-call-only reply: explicit "no answer" line, no canned prose.
- A retry of the same request does not create a second task.

## Completion criteria

- [ ] No chooser/fallback owner remains in chat source.
- [ ] No canned reply text remains; failures are reported as system lines.
- [ ] Named checks and API/worker/web typechecks pass; `plans/README.md` updated.

## STOP conditions

- A non-negotiable rule in `AGENTS.md` must change.
- A check fails twice after a reasonable fix.
- The change needs work outside this repository.
