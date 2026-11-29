# Plan 026: A QA failure nobody could own failed the whole task

## Status

- Priority: P1
- Size: S
- Risk: LOW (the owner rule gains a fallback; no gate, budget or approval change)
- Dependencies: 040 (fix-owner rule), 018 (bare `src` scope)
- Implemented at: `1a14f9d` + the working tree, 2026-11-29

## What the run showed

`create vite react apps for DemoApp` (task `tasks:mx1kn5vn…`, exported
2026-11-29 16:25) failed with:

```
No implementer agent owns the code behind these QA failures, so no fix was attempted
```

Both QA verdicts were structural browser checks — "locator('body') is hidden",
then "Page body is empty" — and `qa.failed` carried them with
`"filePath": ""`. QA then synthesized its findings with an empty path
(`qaFindings`, `packages/worker/src/services/runner/setup.ts:397`), and
`pickFixOwner` returns no owner when no finding names a file
(`packages/worker/src/orchestrator/ownership.ts:81`). The loop took the
`qa.fix_unowned` branch (`packages/worker/src/services/runner/qaLoop.ts:326`)
and failed the task — after the planner had already added `fix-rendering`
(completed) and `repair-empty-body` (completed) for the same failure.

The two earlier failures in that run (`out_of_scope: vite.config.js`) were
already fixed: `isPathWithinOwnership` at `955da48` compared scope strings
literally, so the scope `vite.config.*` could never cover `vite.config.js`. The
glob-aware version landed in `1a14f9d` (`apps/api/functions/lib/ownershipPaths.ts:83`),
and the retry at 16:08 staged all five files, `vite.config.js` included.

## The rule now

`pickPreferredFixOwner` (`packages/worker/src/orchestrator/ownership.ts:125`),
the owner rule every loop reaches through `ownerForFix` / `decideFixOwner`:

1. A finding whose file a candidate's scope claims picks that node (unchanged).
2. A finding that names no file picks the ONE preferred implementer (QA prefers
   the UI ones) — a plan with a single UI implementer has exactly one possible
   owner.
3. Several implementers and a failure that names nothing: fall back to the
   files the run changed (`claimPaths`, passed from `state.fileChanges` at
   `qaLoop.ts:297`) and let scope decide; the loop's own fix nodes are not
   candidates (`isFixNode`, `decisionEngine/fixOwner.ts:94`).
4. A finding that NAMES a file nothing claims stays unowned: a named path is a
   statement, and pointing it at another node is a guess. This keeps the pinned
   cases in `tests/decisionEngine.fixOwner.test.ts` ("no finding path", "a UI
   implementer without a matching path") exactly as they were.

## Definition of done

- `packages/worker/tests/qaFixOwnership.test.ts` — 6 cases: the empty path, the
  single implementer, the three-implementer live plan with the changed files,
  several implementers with nothing changed (still unowned), a check that names
  its own file, and a named file no scope claims (unowned).
- `tests/decisionEngine.fixOwner.test.ts` 19, `tests/qaPolicy.test.ts` (its QA
  owner case had been red: `pickQaFixOwner` never fell back), `phase6Completion`
  2/2, `decisionEngine.golden.test.ts` snapshots unchanged; worker typecheck
  clean.
- Full worker suite: 36 failing files (was 37 before this change), all the same
  sandbox/git/shell group; no new failure. `code-budget`, `import cycles`,
  `module naming`, `test hygiene` unchanged (the three budget failures are
  pre-existing: `chat.ts`, `schema.ts`, `planner.ts`).

## Left open

- The review loop has no preferred owner, so a review finding with no path (or
  an unscoped plan) is still unowned — `tests/reviewLoop.integration.test.ts` is
  red on exactly that, as it was before this change. Plan 018 holds the same
  shape for the bare `src` scope.
- A new dependency the subtask does not name (`react-dom` for "create vite
  react apps") still stops the run for the user's answer: in this run that cost
  40 minutes between 15:36 and 16:07. Nothing in the approval rules forbids it;
  it is a separate decision about how much a task's own wording grants.
