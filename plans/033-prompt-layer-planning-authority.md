# Plan 033: One planning authority across the two prompt layers

> Instructions for the implementer: run each step, run the check, confirm the
> expected result. On a STOP condition, stop and report. Do not guess. When
> done, set this plan's state in `plans/README.md`.

## Status

- Priority: P1
- Size: M
- Risk: MEDIUM (prompt text + one generator; no lifecycle or routing code moves)
- Dependencies: 007, 019, 029, 031, 032
- Planned at: commit `bd96e0ccb2`, 2026-11-29 (audit of the pulled commit)
- State: DONE 2026-11-29 (steps 1 and 2 done; step 3 stays open inside plan 032)

## Why this is needed

The pulled commit appended a `## Fixed-workflow architecture` section to all
seven runtime role personas and told the model that project work goes "through
Lead", while `Lead` is a chat persona that is explicitly forbidden from planning
and the worker has no Lead planning step at all. The prompt a user's task
actually runs with now contradicts itself about who plans, and the "canonical"
prompt set the plans point at is read by nothing at run time, so editing it
changes nothing that ships.

## Target behaviour

| Today | After |
| --- | --- |
| The live CTO prompt says "hand project work through Lead" (`rolePrompts.data.ts:5`) while `plannerAgent.ts:28-33` plans on the CTO only | No runtime persona names a role or stage the worker does not have |
| The live Lead persona both forbids planning (`roles/LEAD.md:10`) and asks for "the structured technical plan" (`rolePrompts.data.ts:6`) | One statement per persona about who plans |
| `packages/worker/src/prompts/architecture/*.md` is read only by a test; the shipped bundle is generated from a different directory | One canonical source, or the unused set deleted |
| A canonical edit silently changes nothing shipped | Drift between the source and the shipped bundle fails a test |

## Current state

- `packages/worker/src/orchestrator/plannerAgent.ts:28-33` — `pickPlannerModelSource`
  returns the run's own CTO and nothing else (plan 029).
- `packages/worker/src/orchestrator/planner.ts:189-193` — the planner is
  persona-free worker code; with no CTO it throws instead of planning.
- `apps/api/functions/lib/prompts/rolePrompts.data.ts:5` — the live CTO persona
  ends with "hand project work through Lead; review QA evidence …".
- `apps/api/functions/lib/prompts/rolePrompts.data.ts:6` and
  `apps/api/functions/lib/prompts/roles/LEAD.md:10` — the live Lead persona says
  "Do not create task plans or DAGs" and then "produce the structured technical
  plan for the CTO to validate".
- `scripts/build-role-prompts.ts:18` — the shipped bundle is generated from
  `apps/api/functions/lib/prompts/roles/*.md`.
- `packages/worker/src/prompts/architecture/compose.ts:7-9` — the canonical set
  is read with `readFileSync`; its only importer is
  `packages/worker/tests/architecturePrompts.test.ts:11`.
- `packages/worker/tests/rolePromptsSource.test.ts` — drift protection exists for
  the `roles/*.md` → `rolePrompts.data.ts` pair only.

## Decisions that must not change during execution

- The CTO stays the single planning authority (root `AGENTS.md`; plan 007).
  `planner.ts` stays the subroutine it is today.
- No second planner, no parallel routing path, and no new dispatch stage. If
  "Lead as technical-planning subroutine" is wanted for real, it is a plan 007
  change and the developer decides it first.
- No schema, approval-gate, budget-gate or lifecycle change.
- Prompt copy stays in English.

## Steps

### Step 1: Remove or justify every reference to a stage the worker does not have

Delete "hand project work through Lead" from the CTO persona
(`roles/CTO.md`) and the planning paragraph from the Lead persona
(`roles/LEAD.md`), or replace both with one sentence that matches
`plannerAgent.ts:28-33`.

**Check**: `npm run prompts:roles` then `grep -c "through Lead" apps/api/functions/lib/prompts/rolePrompts.data.ts` → `0`; the Lead persona has no "produce the structured technical plan".

### Step 2: One canonical statement of the authority

The chosen option (recorded when the plan was executed): keep both file sets,
but make the authority sentence a single literal that both layers must contain,

`The CTO is the single planning authority, the planner is its subroutine, and the scheduler only executes.`

and guard it with `packages/worker/tests/promptAuthority.test.ts`: every shipped
role persona and the canonical `SYSTEM_PROMPT.md` / `CTO_ROLE_PROMPT.md` /
`LEAD_ROLE_PROMPT.md` must contain it, and none of them may name a planning
stage the worker does not have (`through Lead`, `technical-planning subroutine`,
`produce the structured technical plan`, `Creates implementation plans`).

**Check**: `npx vitest run tests/promptAuthority.test.ts` → green; delete the
sentence from one persona file, regenerate, and the test fails.

### Step 3: Bundle before any runtime consumer (plan 032)

Do not add a production call to `systemPrompt()` / `specialistRolePrompt()`
until plan 032 has replaced the `readFileSync` in
`packages/worker/src/prompts/architecture/compose.ts:7-9`.

**Check**: `grep -n "readFileSync" packages/worker/src/prompts/architecture/compose.ts` → no match.

## Test plan

- The runtime persona never names a role that has no stage: a test asserting
  `rolePrompts.data.ts` contains no "through Lead" and no planning claim in the
  Lead entry.
- The shipped bundle equals its source (`tests/rolePromptsSource.test.ts` already
  protects this; keep it green).
- A canonical-set edit that is not regenerated fails a test (only while step 2
  keeps both files).

## Completion criteria

- [x] `npm run prompts:roles` leaves `git diff` empty (data regenerated once, nothing pending).
- [x] `grep -c "through Lead" apps/api/functions/lib/prompts/rolePrompts.data.ts` → `0`.
- [x] No runtime persona claims a planning role for Lead.
- [x] `cd packages/worker && npx tsc --noEmit` → no errors.
- [x] `cd packages/worker && npx vitest run tests/architecturePrompts.test.ts tests/rolePromptsSource.test.ts tests/promptAuthority.test.ts` → green.
- [x] `plans/README.md` state updated (rows 031 and 033).

## Outcome (2026-11-29)

What shipped, and what it proves:

- Every shipped persona states the one authority, and no persona or canonical
  prompt names a Lead planning step (`packages/worker/tests/promptAuthority.test.ts`).
- The live CTO persona creates its own plan instead of handing work "through
  Lead" (`roles/CTO.md`), and the live Lead persona keeps its read-only,
  project-context role (`roles/LEAD.md`).
- The canonical set says the same thing: `CTO_ROLE_PROMPT.md` plans through its
  planner subroutine, `LEAD_ROLE_PROMPT.md` is the project-context role,
  `SYSTEM_PROMPT.md` role boundaries and `OUTPUT_FORMAT.md` heading follow.
- The canonical set is bundled and drift-guarded (plan 032): `data.ts` holds the
  markdown, `compose.ts` reads only the bundle, and no runtime file read is left.

## STOP conditions

- A non-negotiable rule in `AGENTS.md` must change (Lead gaining planning
  authority is one: stop and ask the developer).
- Plan 007 must be rewritten to execute the change.
- A check fails twice after a reasonable fix.
- The work needs files outside this repository.
