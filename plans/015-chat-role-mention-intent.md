# Plan 015: Chat role, mention and intent correctness

> Run each step, run its check, confirm the expected result. On a STOP condition, stop and report.

## Status

- Priority: P1
- Size: L
- Risk: HIGH
- Dependencies: 013 (conversation pick), 007 (CTO authority)
- Planned at commit `863fb9b369`, 2026-11-28

## Why this is needed

Users report that project chat sometimes misses the ask, the chosen role is wrong, and the @mention shown in the reply does not match who actually worked. Static audit of the live code found five concrete paths that produce exactly that, including two regressions in the working tree's plan-013 changes.

## Target behaviour

- A recommendation question gets a recommendation answer, not a Create-task prompt.
- An Indonesian/English question keeps the classifier's semantic subtype (recommendation, research, audit).
- A @mentioned read-only role never owns an auto-created code-change task.
- The activity timeline names the validated handoff target, never a different role taken from prose.
- Typed lifecycle requests (cancel/pause/approve/status) reach their handler instead of a chat answer.

## Current state

- `apps/api/functions/lib/chat/intent.ts:235-237` — `isOptionPickIntent` is true for any `ask`/`recommendation`, with no evidence of an actual button pick.
- `apps/api/functions/chat.ts:1164` — that result flips `isOptionPick`, which disables repo tools (`:1194`) and injects the button-pick guidance (`:1390-1392`).
- `apps/api/functions/chat.ts:290-299` — the deterministic `ask` object hardcodes `subtype: "explanation"` and is spread after `classified`, overwriting the classifier's subtype; the wrong value reaches guidance at `:1171,1382`.
- `apps/api/functions/lib/chat/startTask.ts:144-155` — `mentioned` ids skip `routedOwners` entirely; a @QA code request is dispatched to QA, whose role is write-disabled (`lib/roles.ts:228-246`). The CTO-only refusal at `chat.ts:1208-1218` does not cover other read-only roles.
- `apps/web/components/chat/ActivityTimeline.tsx:92-97` — handoff steps are suppressed when the bubble prose @mentions a different role. `lib/prompts/chat.ts:567` tells the CTO to write an inline @Role while `:540` forbids it.
- `apps/api/functions/lib/chat/intent.ts:187` — `parseIntentResult` rejects every intent except `ask`/`task`, so `handleLifecycleIntent` (`chat.ts:318-372`, called only at `:1180-1183`) is unreachable.

## Decisions that must not change during execution

- No regex, word list or hardcoded role/intent mapping; role and intent stay with the LLM classifier and the live registry (root AGENTS, strict constraints 1 and 3).
- The human approval gate, budget gate and terminal-status guard are untouched.
- `@Role` remains the mention syntax; the structured `handoff` array stays authoritative for who owns the work.
- Do not disturb the uncommitted plan-013 edits in `chat.ts`, `intent.ts` and `prompts/chat.ts`; this plan builds on them.

## Steps

### Step 1: only treat a real pick as a pick

Add an explicit `pickedOption` boolean to the classifier result (or check the stored `[options]` marker from `chat.ts:170`); `isOptionPickIntent` returns true only with that evidence. Keep `isOptionPickText` as the pre-intent fast path.

**Check**: `npx --workspace=@fhara/api vitest run lib/chat/intentIndonesian.test.ts` → the "recommendation without options" case is no longer a pick; the existing option-pick cases still are.

### Step 2: keep the classifier's ask subtype

In `resolveIntent`, when `classified?.intent === "ask"`, preserve `classified.subtype` (and owner) instead of the hardcoded `"explanation"`.

**Check**: add a question with `subtype: "recommendation"` to `chatOffer.test.ts` → the task intent carries `recommendation`, not `explanation`.

### Step 3: refuse read-only mentioned owners for work-shaped requests

Before auto-dispatching a task from a @mention, require a write-capable role; otherwise emit the existing redirect system line with a writer role and pass that id.

**Check**: add a "@QA perbaiki bug" case to `chatOffer.test.ts` → task owner is a writing role, QA is not assigned.

### Step 4: make the timeline read only the validated handoff

Render every `isHandoffStep` row; drop the prose-based filter in `ActivityTimeline.tsx:92-97` and remove the contradictory inline-@ sentence in `prompts/chat.ts:567`.

**Check**: `cd apps/web && npm test` → activity suites green; a bubble that says @QA with a stored backend handoff shows one "Asking Backend" row.

### Step 5: let lifecycle intents reach their handler

Accept the full `IntentResult["intent"]` and subtype union in `parseIntentResult`, and add the lifecycle values to the classifier schema prompt.

**Check**: add "pause/cancel" cases to `intentRoute.test.ts` → `resolveIntent` returns those intents, fail-closed `ask` stays for unparseable output.

### Step 6: typecheck both surfaces

**Check**: `cd apps/api/functions && npm run typecheck` and `cd apps/web && npm run typecheck` → green.

## Follow-up (2026-11-28): sticky Team target looked like a mention

A plain chat with no `@mention` still produced `Frontend will handle this request: the mentioned role cannot write files.` Cause: `recipientsFor` in `ChatPanel.tsx` fell back to a `targetId` restored from localStorage, so the Team selector's last pick was sent as `preferredAgentIds` forever. Fix: the target is one-shot — `clearDraft` and the option-pick path call `setTargetId(null)` after a successful send, and the redirect copy in `startTask.ts` now says "selected recipient" instead of "mentioned role". The O4 rule ("un-mentioned messages go to the team and the server routes them") is unchanged.

**Check**: web + API typecheck; a plain work prompt after selecting a read-only Team target must not emit the redirect system line, and the target must be cleared after the send.

## Follow-up (2026-11-28): greeting answered by a coding role

A bare `halo` was answered by Backend: `pickGreetingResponders` treated `backend` as "Support", and Lead only answered earlier because a stale Team target leaked into `preferredAgentIds`. Fix: prefer Lead (`resolveRoleKey(role) === "lead"`) for greetings before Support, keep explicit mentions authoritative; `chatIntent.test.ts` covers "Lead, not a coding role". Live check after a fresh stack start: `halo` → **Lead**.

**Check**: `npx vitest run functions/chatIntent.test.ts` → green; API typecheck → green.

## Test plan

- Invariant: a user's semantic intent and the validated handoff, not prose or a hardcoded subtype, decide the answer and the owner.
- Negative: no pick evidence → no button prompt; read-only mention → no code task; unparseable classifier output → `ask`.
- No live-provider or Playwright test in the default suite.
