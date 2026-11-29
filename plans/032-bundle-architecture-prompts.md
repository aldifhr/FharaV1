# Plan 032: Bundle the architecture prompts for runtime

> Instructions for the implementer: run each step, run the check, confirm the
> expected result. On a STOP condition, stop and report. Do not guess. When
> done, set this plan's state in `plans/README.md`.

## Status

- Priority: P2
- Size: S
- Risk: LOW (build-time generation only)
- Dependencies: 031
- Planned at: commit `191b857c2b`, 2026-11-29
- State: DONE 2026-11-29 (generator + bundled data + drift test; `compose.ts` no longer reads files)

## Why this was requested

The canonical prompt set in `packages/worker/src/prompts/architecture/*.md` is
read with `readFileSync` at call time (`compose.ts:7-8`). That works when the
worker runs from source, but FharaRuntime and deployed workers run bundled code
without the markdown files — the same problem already solved for role prompts
by `rolePrompts.data.ts` (`rolePromptSource.ts:5-6`). The first runtime consumer
of `systemPrompt()` / `specialistRolePrompt()` would throw ENOENT.

## Current state

- `packages/worker/src/prompts/architecture/compose.ts:7-8` — `readFileSync` in
  `text(name)`.
- `packages/worker/src/prompts/architecture/compose.ts:11-15,29-38,68` — every
  public prompt function goes through `text`.
- `apps/api/functions/lib/prompts/rolePromptSource.ts:5-6` — documents that
  runtime cannot read files; `rolePrompts.data.ts` is generated.
- `scripts/build-role-prompts.ts` — existing generator pattern.
- `packages/worker/tests/architecturePrompts.test.ts` — current prompt tests.

## Steps

### Step 1: Generate a bundled data module

Add `scripts/build-architecture-prompts.ts` that reads the nine markdown files
and writes `packages/worker/src/prompts/architecture/data.ts` with a
`Record<string, string>` of normalized text. Add a root script
`prompts:architecture` in `package.json`.

**Check**: `pnpm run prompts:architecture` writes the file; API/worker
typechecks stay clean.

### Step 2: Make `compose.ts` use the data module

Replace `readFileSync` with the generated map. Keep the same public function
signatures and the literal placeholder substitution (no regex).

**Check**: `pnpm --filter @fhara/worker exec vitest run tests/architecturePrompts.test.ts` → green.

### Step 3: Drift protection

Extend `architecturePrompts.test.ts` so the generated data must equal the
markdown sources, mirroring `rolePromptsSource.test.ts`.

**Check**: change one markdown file without regenerating → test fails;
regenerate → green.

## Test plan

- No `node:fs` import left in the architecture prompt module.
- Generated data matches every source file.
- Role composition and task placeholders still resolve.

## Completion criteria

- [x] `compose.ts` has no runtime file reads.
- [x] Generated data module exists and is checked by a test.
- [x] Worker typecheck and prompt tests pass.
- [x] `plans/README.md` state updated.

## Outcome (2026-11-29)

- `scripts/build-architecture-prompts.ts` reads the 7 top-level `*.md` and the 5
  `roles/*.md` files and writes `packages/worker/src/prompts/architecture/data.ts`
  (`ARCHITECTURE_PROMPTS`, keyed by relative path). Root script:
  `npm run prompts:architecture`.
- `compose.ts` reads only the bundle and throws on a missing key, so a bundled or
  deployed worker can no longer hit ENOENT.
- `tests/architecturePrompts.test.ts` compares the bundle with the markdown
  sources and asserts `compose.ts` imports no `node:fs`; deleting the bundle,
  editing a source without regenerating, or reintroducing a file read fails it
  (checked by editing `SYSTEM_PROMPT.md`, watching the test fail, then
  regenerating).

## STOP conditions

- A non-negotiable rule in `AGENTS.md` must change.
- A check fails twice after a reasonable fix.
- The generator needs work outside this repository.
