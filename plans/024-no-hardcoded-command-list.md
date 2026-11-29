# Plan 024: No hardcoded command list

> Instructions for the implementer: run each step, run the check, confirm the
> expected result. On a STOP condition, stop and report. Do not guess. When
> done, set this plan's state in `plans/README.md`.

## Status

- Priority: P0
- Size: M
- Risk: MEDIUM (it removes the last static gate in front of the approval gate,
  so every path must fail closed without a row)
- Dependencies: 023 (the user approves a command, not a fixed argv list)
- Planned at: working tree on top of commit `0dde373`, 2026-11-29

## Why this is needed

Plan 023 turned the exact-argv allowlist into an auto-approve list, but the list
itself was still hardcoded in two places, and it decided more than permission:

- `packages/worker/src/utils/commandAllowlist.ts:11` — `ALLOWED_ARGV` (npm
  test/build/typecheck, `npx tsc`, four `git` reads, `node --version`).
- `apps/api/functions/lib/chat/runRequest.ts:14` — `CHAT_ALLOWED_ARGV`, its
  mirror (the parity test pinned them equal).
- `packages/worker/src/orchestrator/classifier.ts:169` — `allowlistedLineMatches`
  made a chat message a "run request" only if it literally contained one of those
  lines, and the result was filtered through `ALLOWED_ARGV` again.
- `packages/worker/src/orchestrator/semanticClassifier.ts:250` — a model that
  answered `kind: "command"` was downgraded to `research` unless those lines
  appeared in the words.

So the list decided permission *and* routing, and the developer's own rule
("No hardcoded routing: the LLM understands intent") was broken by it. The
symptom: "install nextjs" could not become a shell task at all.

## Target behaviour

| Ask in chat | Before | After |
| --- | --- | --- |
| "install nextjs" | not a run request → never a shell task | the classifier/planner may choose a shell task; the shell agent proposes `npx create-next-app@latest .`; the user approves that argv; it runs |
| "run the tests" | a run request only because the line was on the list | still a run request (run verb + target), and the approval row decides |
| "cat .env" | refused by the L2 shell guard | unchanged: refused by the L2 shell guard |
| "rm -rf ." | refused (not on the list) | asks, never offers "Always allow", and names the danger |
| any command, no approval channel | the allowlisted subset ran | nothing runs: fail closed |

## Current state

- `packages/worker/src/utils/commandAllowlist.ts` — the list, `isCommandAllowed`,
  `allowedCommandLines`, `parseAllowedCommandLine`, `isInteractiveCommand`.
- `packages/worker/src/tools/runCommand.ts:77` and
  `packages/worker/src/tools/runPty.ts:181` — the allowlist check.
- `packages/worker/src/execution/agentExecutor.ts:2526` — the shell node's gate.
- `packages/worker/src/prompts/shell.ts:16` — the prompt listed the matrix.
- `apps/api/functions/lib/chat/runRequest.ts:14` and `:96` — the mirror.

## Decisions that must not change during execution

- No allowlist, no prefix/substring matching, no shell string: `runCommand` and
  `runPty` take one exact argv and require `approved`.
- Every agent command keeps an approval row; the row records the exact argv, and
  the backend re-checks it (`commandRules.ts`).
- The L2 shell guard and `dangerousCommandReason` keep running first, in every
  mode, and dangerous commands never offer "Always allow".
- The `run`-verb + target mapping ("run the tests" → `npm run test`) stays: it is
  a wording fast path, not a permission list, and never gates what may run.
- Streaming choice (`isInteractiveCommand`) stays, but only as "does this need
  the live tail": one-shot reads on exec, everything else on the PTY.

## Steps

### Step 1: Delete the list, keep the gate

`utils/commandStreaming.ts` replaces `utils/commandAllowlist.ts` and holds only
the one-shot/streaming split. `runCommand`/`runPty` keep the shell guard and
require `approved`, with no list.

**Check**: `npx vitest run tests/runCommand.test.ts` → a command without
`approved` throws `no approval recorded`; with `approved` it reaches the spawn.

### Step 2: The shell node always asks

`execution/agentExecutor.ts` denies only when no approval channel exists, and
otherwise lets the approval row decide (dangerous commands still always ask).

**Check**: `npx vitest run tests/shellCommand.test.ts` → `npm install next` with
a channel ends as a declined subtask, never as "not allowlisted".

### Step 3: Routing stops depending on the list

`orchestrator/classifier.ts` drops `allowlistedLineMatches` and the
`ALLOWED_ARGV` filter; `orchestrator/semanticClassifier.ts` keeps the model's
`command` kind; `apps/api/functions/lib/chat/runRequest.ts` drops its mirror.
`packages/worker/tests/chatRunRequestParity.test.ts` now compares the two
detectors only.

**Check**: `npx vitest run tests/chatRunRequestParity.test.ts
tests/shellCommand.test.ts` → parity holds over the corpus.

### Step 4: Record the invariant

`AGENTS.md` non-negotiable 4, `apps/api/functions/lib/commandRules.ts:7` and
`packages/worker/src/services/runner/commandApproval.ts:20`.

## Test plan

- `runCommand` refuses any command without `approved`; the shell guard refuses
  first (`printenv`).
- The shell node with no approval channel fails closed; with a channel it asks.
- `detectRunCommands` still maps "run the tests"/"jalankan tes" and still
  refuses questions; it no longer needs a literal command line.
- Parity: the api mirror and the worker detector agree.

## Completion criteria

- [ ] `grep -rn "ALLOWED_ARGV\|isCommandAllowed\|CHAT_ALLOWED_ARGV"
      packages/worker/src apps/api/functions/lib` → nothing.
- [ ] `grep -rn "commandAllowlist" packages apps` → nothing.
- [ ] `npx vitest run tests/runCommand.test.ts tests/shellCommand.test.ts
      tests/chatRunRequestParity.test.ts tests/runPty.test.ts
      tests/runPtyHistory.test.ts tests/l2SecretGuard.test.ts` green.
- [ ] `npm run --workspace=@fhara/worker typecheck` and
      `npm run --workspace=@fhara/api typecheck` clean.
- [ ] `pnpm run check:guards` green (naming baseline refreshed).

## STOP conditions

- A path runs an agent command without an approval row.
- The dangerous-command rules would stop running before the approval.
- A check fails twice after a reasonable fix.
