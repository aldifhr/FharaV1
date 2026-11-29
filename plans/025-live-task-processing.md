# Plan 025: The task thread shows the run while it happens

> Status: done in the same change that records it. Short plan for a two-surface
> change (one backend query, one web block), written after the fact because the
> thread panel had no live view at all.

## Status

- Priority: P2
- Size: S
- Risk: LOW (read-only query, no new table, no new sink)
- Dependencies: 016, 022
- Implemented at: `HEAD` after 024, 2026-11-29

## The problem

The task thread (`apps/web/components/TaskThreadPanel.tsx`) showed the plan, the
messages and, once a task failed, its events. While a task ran there was nothing
about what it was doing: `subtasks.activity`, the streamed tail
(`subtaskLive`) and the tool events in `taskEvents` were only on the board and
the runs page (`apps/web/components/board/BoardTaskCard.tsx:137`,
`apps/web/app/runs/[taskId]/page.tsx:190`). Tool events never reach the
canonical stream — `native.tool` and `shell.command` have no entry in
`apps/api/functions/lib/canonicalEvents.ts:7` — so `listAgentEvents` alone could
not show them.

## What changed

- `apps/api/functions/executionView.ts` — `liveSteps` query: the subtasks that
  run or wait (`activity`, `activityAt`, `startedAt`, assigned agent), the plan's
  progress, and the newest 24 events of the types the block shows, read from one
  indexed window of `taskEvents` (`by_task_and_sequence`, 120 scanned). Gated by
  `getVisibleTask` like every other task read.
- `apps/web/lib/liveSteps.ts` — pure mapping from those events to step rows
  ("Reading src/a.ts", "Ran npx create-vite", "Waiting for approval git push",
  "Checked verify:typecheck · failed"), the newest decision reasoning, the
  subtask that reported activity last, and the elapsed label.
- `apps/web/components/chat/TaskLiveActivity.tsx` — the block: role + activity +
  `3/7` + elapsed, the streamed output (`SubtaskLiveOutput`), the step rows, and
  the reasoning behind a collapsed disclosure. Rendered at the end of the thread
  by `TaskThreadPanel.tsx` only while the task is not closed; the query is
  skipped once it is.

## Why not a new stream

`AGENTS.md` (Observability) keeps `taskEvents` as the only event sink, and
`subtaskLive` as the only streamed-text row. The block reads both, plus the
`subtasks` rows the thread already subscribes to through `executionView`.

## Definition of done

- `apps/api/functions/executionView.test.ts` — 4/4: progress, active rows, the
  newest steps oldest-first with other tasks filtered out, a closed task with
  nothing active, a deleted task reading null, the 24-row bound, and the
  visibility gate.
- `apps/web/tests/unit/liveSteps.test.mjs` — 7/7: every step kind, the newest
  decision reasoning, the current subtask, the elapsed label.
- `tsc --noEmit` clean for `apps/web` and for `apps/api/functions`.
- `node scripts/code-budget.mjs`, `check-import-cycles`, `check-module-naming`,
  `check-test-hygiene` — unchanged (the three code-budget failures are
  pre-existing: `chat.ts`, `schema.ts`, `planner.ts`).

## Known limits

- Reasoning is the orchestrator's recorded decision reasoning
  (`orchestrator.decision`), not the model's hidden thinking: the native
  providers' `reasoning` parts are not parsed (`nativeEvents.ts` maps `text`,
  `tool`, `step_finish` and `error` only), so nothing streams it. The streamed
  answer text is shown as it arrives.
- The block shows the running subtask; a plan that runs several at once names the
  newest and says how many others are running.
- `git status`-level verification only: the panel was not opened in a browser
  from here.
