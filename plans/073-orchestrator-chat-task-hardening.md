# Orchestrator, project chat, and task hardening

State: partial

## Context

A real project-chat task failed before execution because the planner returned an
empty `subtasks` array. The audit also found a recovery gap around completed
executions and CTO decisions, ignored stale dynamic-subtask persistence results,
non-idempotent direct task-creation callers, and a project-chat queue that can
silently omit queued messages after reload.

## Decision

Keep the CTO as the only planning authority and the existing planner as its
subroutine. Correct one invalid planner response at most once using the same CTO
model chain; preserve budget and cancellation gates, and fail closed if the
correction is still invalid. Do not introduce heuristic role routing or a
second planning path.

Make completed execution outcomes recoverable without re-running completed
work. Do not schedule dynamic nodes unless persistence confirms they were
accepted. Use the existing task/event and execution records; do not add a
separate tracing system.

Keep load-aware routing best-effort: it may prefer a less-loaded capable agent
but does not reserve global concurrency slots. An incomplete load snapshot must
not be treated as complete.

The user asked to defer a new project-chat LLM budget policy. That work is
explicitly out of scope for this change.

## Scope

- Add a single, budget-gated correction attempt for structurally invalid planner
  output.
- Close the completed-execution/decision recovery window without replaying
  completed agent work.
- Stop the local scheduler from admitting dynamic subtasks refused as stale or
  lease-lost by persistence.
- Supply stable idempotency keys from manual task-creation paths.
- Prevent project-chat queue overflow from silently dropping unsent messages;
  replace the slash-command regex with literal parsing.
- Preserve advisory load-aware behavior and avoid routing based on a truncated
  snapshot.

## Delivery state

Implemented: one budget-gated planner correction attempt; fail-closed dynamic
subtask persistence; stable idempotency keys for direct task creation; bounded,
lossless project-chat queue persistence; literal slash-command parsing.

Deferred: replaying a completed execution whose CTO decision was interrupted
requires a durable decision-application boundary and focused crash-recovery
tests. The load query also needs to expose its truncation signal before the
worker can safely use that snapshot. Neither backend contract change was made
in this pass; the generated Fhara runtime guidelines were unavailable after
the prescribed installer could not resolve an executable.

## Validation

Add focused regression tests for each changed behavior. Run worker and web
typechecks and targeted tests. The changed-path gate remains to be run after
the generated runtime guidance is available.
