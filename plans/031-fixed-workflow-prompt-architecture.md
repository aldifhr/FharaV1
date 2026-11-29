# Plan 031: Fixed-workflow prompt architecture

> Instructions for the implementer: run each step, run the check, confirm the
> expected result. On a STOP condition, stop and report. Do not guess. When
> done, set this plan's state in `plans/README.md`.

## Status

- Priority: P1
- Size: L
- Risk: MEDIUM (prompt + schema layer; lifecycle semantics stay unchanged)
- Dependencies: 007, 019, 028, 029
- Planned at: commit `191b857c2b`, 2026-11-29

## Why this was requested

The developer supplied a fixed-workflow prompt architecture: one system
prompt, role prompts (CTO, Lead, specialist template + five role configs, QA),
a task template, and four JSON output shapes that must be schema-validated at
runtime. The workflow mechanisms themselves already exist in Fhara; the
missing part is a canonical, validated prompt/output layer.

## Decision recorded from the developer

Lead is a **subroutine under CTO**, not a second planning authority. The CTO
stays the single authority (root `AGENTS.md`, plan 007). No second planner,
router, or dispatch path is introduced by this plan.

## Current state

### Implemented (increment 1)

- `packages/worker/src/prompts/architecture/SYSTEM_PROMPT.md`
- `CTO_ROLE_PROMPT.md`, `LEAD_ROLE_PROMPT.md`, `QA_ROLE_PROMPT.md`
- `SPECIALIST_ROLE_PROMPT.md` + `roles/{frontend,backend,designer,devops,growth}.md`
- `TASK_PROMPT.md`, `OUTPUT_FORMAT.md`
- `outputSchemas.ts` — Zod schemas for all four outputs
- `compose.ts` — literal placeholder substitution (no regex), role config parsing
- `index.ts` — public exports
- `packages/worker/tests/architecturePrompts.test.ts` — 5 tests

### Existing mechanisms that satisfy section 4 of the spec

| Required mechanism | Existing owner |
| --- | --- |
| Request classification | `apps/api/functions/lib/chat/` + `orchestrator/classifier.ts` |
| Workflow state machine | `services/runner/` (`planning.ts`, `executePlan.ts`, `terminal.ts`) |
| Task validation | `orchestrator/planValidator.ts` |
| Role validation | `lib/roles.ts`, `orchestrator/capabilities.ts` |
| Dependency scheduler | `scheduler/dagScheduler.ts` |
| Parallel execution | `services/runner/executePlan.ts` |
| Task lifecycle | `services/taskRunner.ts`, `orchestration.ts` |
| QA gate / rework | `services/runner/qaLoop.ts`, `verifyLoop.ts`, `reviewLoop.ts` |
| Final review / aggregation | `services/runner/finalize.ts`, `orchestrator/responseOwner.ts` |

## Steps still open (increment 2)

### Step 1: Wire composed role prompts into the runtime — DONE 2026-11-29

Each `roles/*.md` persona now carries a `## Fixed-workflow architecture`
section that states the canonical rules (CTO single authority, Lead as its
planning subroutine, system-owned lifecycle, honest structured reporting) while
keeping every load-bearing runtime instruction. The canonical source remains
`packages/worker/src/prompts/architecture/*`; the runtime prompt is the generated
bundle. `rolePrompts.data.ts` was regenerated with `pnpm run prompts:roles`.

**Check**: API typecheck clean; `rolePromptsSource.test.ts` +
`architecturePrompts.test.ts` 23/23 pass.

### Step 2: Validate outputs with the Zod schemas at parse points — PARTIAL

Added `validateOutput.ts`: `parseArchitectureOutput` and
`parseArchitectureJson` validate all four documented shapes fail-closed, with
literal JSON extraction (no regex). Exported from `architecture/index.ts` and
covered by 2 extra tests (25/25 with the prompt tests).

Not yet enforced at the runtime parse points: the producers still emit their
own shapes (planner JSON, QA verdict, CTO decision), so wiring the canonical
schemas there now would reject every real output. That migration is a separate
contract change. `@fhara/api` also has no `zod` dependency, so the schemas and
parser stay worker-side.

**Check**: worker typecheck clean; 25/25 prompt + parser tests pass. Runtime
enforcement deferred until the producer contract change is planned.

### Step 3: Activate roles incrementally

CTO → Lead → Backend/Frontend → QA → CTO first; Designer/DevOps/Growth after
lifecycle and dependency scheduling are stable.

**Check**: smoke test in the running app; no new orchestration path.

## Completion criteria

- [x] Canonical prompt files and Zod schemas exist and are tested.
- [x] Runtime prompt consumers use the canonical architecture rules.
- [ ] Output schemas enforced at parse points (deferred — producer contract change).
- [ ] Both typechecks and focused suites pass after wiring.
- [ ] `plans/README.md` state updated.

## STOP conditions

- A non-negotiable rule in `AGENTS.md` must change.
- A second planner or dispatch path would be introduced.
- A check fails twice after a reasonable fix.
