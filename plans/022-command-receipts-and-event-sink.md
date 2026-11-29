# Plan 022: Durable command receipts and one event sink

> Instructions for the implementer: run each step, run the check, confirm the
> expected result. On a STOP condition, stop and report. Do not guess. When
> done, set this plan's state in `plans/README.md`.

## Status

- Priority: P1
- Size: M (three steps; step 1 is small and additive)
- Risk: MEDIUM (it changes when a second task is or is not created)
- Dependencies: 007 (CTO as the single planning authority), 019, 021
- Planned at: working tree on top of commit `0dde373`, 2026-11-29

## Why this is needed

Fhara's own requirement list (§6 of the hybrid-orchestration brief) names six
failures of execution control: a duplicate task, a duplicate delegation, an
unbounded delegation loop, repeated QA with no change, two agents on the same
work, and a task marked done on an agent's claim. Most of those are decided by
*who is allowed to write what*, and today each is guarded by its own ad-hoc
check — for example `lib/chat/startTask.ts:70` lists the project's tasks and
compares the command string, while the same mutation re-checks an offer's
`usedTaskId` at `tasks.ts:174`. There is no single record of "this command was
already applied".

Upstream (t3code, the repository FharaV1 descends from) solves this
structurally: a command carries an idempotency key, `CommandReceiptStore` keeps
the receipt, `EventSink` commits events + projections + receipts + outbox
effects in one transaction, and `EffectWorker` runs side effects after the
commit. Fhara already has the first half of that idea in its schema and does not
use it:

- `schema.ts:401` — `tasks.idempotencyKey`, with the index
  `by_idempotency` at `schema.ts:507`;
- `schema.ts:976` — `taskEvents.eventKey` ("Idempotency key (t3code idea #2)");
- but the only writer of `tasks.idempotencyKey` is `scheduledTasks.ts:104`
  (`sched:<id>:<dueAt>`). Every chat path writes no key at all.

## Target behaviour

| Situation | Before | After |
| --- | --- | --- |
| the same chat message dispatches a task twice (retry, double send, both an auto-create and a button click) | two rows, two planning runs | one row; the second dispatch returns the first task |
| two different messages ask for the same words | a text comparison (`startTask.ts:70`) decides | unchanged: two tasks, because the receipt is keyed by the message |
| the same message after its task was deleted | a new task | a new task (the receipt lives on the task row) |
| a scheduled task fires twice for one occurrence | already one row | unchanged (`sched:` key) |

## Current state

- `tasks.ts:135` — `createFromCommand`, the one mutation every chat path uses.
  It already returns the existing task for a reused `offerMessageId`
  (`tasks.ts:174`), but that only covers the button and only while the offer
  row still points at a task.
- `lib/chat/startTask.ts:52` — `createChatTask`, called by
  `dispatchTaskFromChat` (an explicit command, `/task`, or the auto-create path)
  and by `startOfferedTask` (a "gas" reply). It passes `offerMessageId` when it
  has one.
- `lib/chat/startTask.ts:70` — the text dedupe to keep.
- `scheduledTasks.ts:91` — the pattern to copy: a key lookup before the insert.

## Decisions that must not change

- No schema change: the column and index already exist, and it stays
  `v.optional` (non-negotiable 7).
- The key is namespaced (`chat:<messageId>`, `chat-offer:<messageId>`,
  `sched:<id>:<at>`), so the one column serves every creation path.
- A receipt never hands a task from one project to another.
- Approval, budget, sandbox and lifecycle guards are untouched; this plan only
  makes a repeated dispatch a no-op.

## Steps

### Step 1: A receipt on the chat task-creation path

- `tasks.createFromCommand` takes an optional `idempotencyKey`, looks for a task
  in the same project with that key, and returns it instead of inserting a
  second; the insert stores the key.
- `lib/chat/startTask.ts` derives the key: `chat-offer:<offerMessageId>` when
  the task starts from an offer (a "gas" reply or the button's message), else
  `chat:<userMessageId>`. The text dedupe stays.

**Check**: `npx vitest run taskCommandReceipt.test.ts` → one task, the same id
returned twice, two tasks for two keys, no cross-project hand-off.
**Check**: `npx tsc --noEmit -p functions/tsconfig.json` → clean.

### Step 2: A receipt on the delegation path

- `delegations` gains an optional `idempotencyKey` with the index
  `by_task_and_idempotency` (`schema.ts`, additive: the field stays
  `v.optional`, so no migration).
- `orchestration.recordDelegation` reads the receipt before it writes: a replayed
  command returns the row it already recorded and writes no second delegation,
  event or decision record.
- **Not wired from the worker** (decision): `decision.ts:588` already runs once
  per decision turn, and `decisionTurns` carries its own turn receipt, so a
  content key would add no protection but could swallow a legitimate
  re-delegation of the same node after a retry. The key is there for a caller
  that owns a command identity (a plan version + node + attempt).

**Check**: `npx vitest run taskCommandReceipt.test.ts` → one delegation and one
event for a repeated key; two for a new plan version; unchanged without a key.

### Step 3: One event sink — verified, no code left in the backend

Each backend mutation that changes task state already commits that state and its
event (or its receipt) in one transaction:

- `orchestration.completeTask` — task patch + its `appendTaskEvent` in the same
  handler (`orchestration.ts:1867`, event at relative line 63).
- `orchestration.recordDelegation` — delegation row + receipt + event + decision
  record in one handler.
- `lib/chat/startTask.ts` → `tasks.createFromCommand` — task, receipt, thread,
  user message and the offer's `usedTaskId` in one handler.
- `taskControl.ts` pause / resume / cancel / steer — status patch and its
  `lifecycleHistory` row in one handler.

The only remaining window is the worker's own auxiliary `logEvent` calls, which
are advisory (a failed one leaves a missing event, never a state nobody wrote).
Changing that needs a new token-gated worker mutation and rewriting the worker's
call sites; it is not needed for the six failures listed above, so it is out.

## Test plan

- `taskCommandReceipt.test.ts` — a repeated key returns the same task and writes
  one row; a different key writes a second row; a key used in another project
  does not hand back that project's task; the key is stored on the row.
- The existing `taskCreationPaths.test.ts` keeps its pool/hint contract.

## Completion criteria

- [x] `tasks.createFromCommand` accepts and honours an `idempotencyKey`.
- [x] The chat paths pass a namespaced key.
- [x] `orchestration.recordDelegation` accepts and honours an `idempotencyKey`.
- [x] Every backend state change that matters already commits its event or
  receipt in the same mutation (step 3 verified; the worker's auxiliary events
  are out, with the reason recorded).
- [x] `taskCommandReceipt.test.ts` (7 tests) passes and the api typecheck is clean.

## Verification

```
cd apps/api
npx tsc --noEmit -p functions/tsconfig.json
  → clean
npx vitest run functions/taskCommandReceipt.test.ts
  → 7 passed (4 task receipts, 3 delegation receipts)
npx vitest run functions/scheduledTasks.test.ts functions/lib/chat/owner.test.ts \
    functions/lib/chat/writeOffer.test.ts
  → 3 files passed (the scheduled path shares the task column and is unaffected)
```

Not verified: `taskCreationPaths.test.ts` (7 of its tests) still fails on the
pre-existing bundle harness of plan 020 — the task pool comes back empty because
the mocked intent classifier never reaches the bundled action. That failure does
not involve this plan's code path: the task row it inspects was created by the
first dispatch, with the routing decision already missing.

## STOP conditions

- A receipt would have to change a terminal task or a lifecycle guard.
- The change needs a new required column or a destructive migration.
- A test currently pinning "two tasks for two sends" has to be weakened.
