---
name: prove-tests
description: Verify changed code and tests via unused-code, revert, diff-scoped mutation, coverage, and test-smell checks (TS/JS, Rust, Python, Swift). Use after coding on a branch before calling work done.
---

# Prove tests

Agents tend to leave unused helpers behind and write tests that pass without proving anything. This skill checks the lines a change adds, against a base ref, in two ways: mechanical checks run by a script, and a smell review you do yourself with the checklist below. It works on TypeScript/JavaScript, Rust, Python and Swift projects.

## When to run

- After finishing code and tests on a branch, before reporting the work done.
- When reviewing someone else's change and asked whether its tests hold up.
- In `deslop`, use the `unused` subcommand alone.
- For high-risk logic (money, auth, state machines, Solana programs), pair `prove.py` with the **Blind adversarial pass** below so missing checks and sequence bugs are tested too.

## Commands

```bash
python3 <this-skill>/scripts/prove.py doctor --path <project-dir>
python3 <this-skill>/scripts/prove.py fast --base <ref> --path <project-dir> --out <report.json>
python3 <this-skill>/scripts/prove.py all --base <ref> --path <project-dir> --out <report.json>
python3 <this-skill>/scripts/prove.py unused|suppress|revert|mutate|coverage --base <ref> --path <project-dir>
python3 <this-skill>/scripts/prove.py triage --out <report.json> --accept <section>:<index> --reason "<why>"
python3 <this-skill>/scripts/prove.py triage --out <report.json> --mark-smells-reviewed
```

- `doctor` checks installed tools and toolchain availability for the detected language before running checks.
- `fast` runs `unused`, `suppress`, `revert`, and `coverage` without slow mutation testing. Use `fast` on routine UI or quick branches, and `all` or scoped `mutate` on critical logic.
- `triage` records accepted findings, test smells (`--add-smell <test-id> --smell T1..T6 --evidence "<fact>"`), and smell-review attestation (`--mark-smells-reviewed`) directly in the JSON report without hand-editing JSON.
- Scope mutation with `--mutate-only <glob>`, `--mutate-exclude <glob>`, or `--max-mutants <N>` when a branch mixes UI layout edits with core logic.
- `--base` is the ref before the change, usually `main`. By default, `prove.py` resolves `git merge-base <base> HEAD` so advancing `main` does not pollute branch diffs; pass `--exact-base` to diff literally against `--base`. The diff runs from the resolved base to the working tree, so uncommitted and untracked files count.
- `--path` is the project directory, the one holding `package.json` (or `Cargo.toml` and so on). The language is detected from it; `--lang ts` overrides.
- With `--out`, the JSON goes to that file and a markdown summary goes next to it (`.md`) and to stdout. Without `--out`, JSON goes to stdout and the summary to stderr.
- The exit code is 1 if a check's tool failed. The other checks still run, and the failure is named at the top of the summary.
- `--strict` also exits 2 while any finding is neither fixed nor accepted with a specific reason (at least 12 characters, no placeholders like `"fine"` or `"later"`), or when tests were checked by `revert` without `meta.smells_reviewed` recorded via `prove.py triage --mark-smells-reviewed`. A recorded smell stays open until you accept it or delete it from `smells` after fixing the test.

Per-language setup and known issues: [TypeScript](references/ts.md), [Rust](references/rust.md), [Python](references/python.md), [Swift](references/swift.md). The adapter contract for adding a language is in [references/adapters.md](references/adapters.md). Key details:

- Rust runs `cargo-mutants` plus a targeted boundary pass (`>= -> >`, `<= -> <`) from `mutate_fallback.py`, and isolates single non-compiling inline `#[cfg(test)]` functions in the revert worktree.
- Python prefers `.venv` + `pytest`/`mutmut`, and falls back cleanly to system `python3`, `unittest`, and `mutate_fallback.py` when those tools are absent or `mutmut` internals break on upgrade.
- TypeScript auto-excludes Playwright `*.spec.*` files from vitest runs when Playwright is detected, ignores conditional `test.skip(condition, reason)` guards, skips JSX `className`/`style` string mutants, and auto-enables Stryker `inPlace` when relative imports leave the package root.
- Swift supports both Swift Testing event streams and XCTest stdout parsing; set `DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer` when Command Line Tools cannot load `Package.swift`.
- `prove-tests` verifies lines that exist; pair it with blind adversarial and stateful property tests on high-risk changes to catch missing checks and state-machine bugs.

## Reading the report

| Key | What it means | Usual fix |
|---|---|---|
| `unused` | Symbols, files or dependencies added by the change that nothing uses (`symbol` is `(file)` for a whole file). | Delete it, or wire it up if it was meant to be used. |
| `suppressions` | New comments or attributes that switch a check off: mutation (`Stryker disable`, `# pragma: no mutate`, `#[mutants::skip]`), coverage (`istanbul`/`c8`/`v8 ignore`, `# pragma: no cover`), unused (`#[allow(dead_code)]`, `# noqa`, `periphery:ignore`, `eslint-disable ... no-unused`), skipped tests (`it.skip`, `.only`, `#[ignore]`, `pytest.mark.skip`, `XCTSkip`), and exclude/ignore lines added to tool config files. | Remove it and fix what it hid. Accept only with a reason the code itself can't express, such as a generated file. |
| `revert` | Each new or changed test, rerun with production code restored to base. `failed` is good: the test depends on the change. `compile_only` means it fails only because the new API is missing at base, which is weaker evidence but fine. `still_passes` means the test doesn't prove the change. | Change the inputs so they reach the new code path. |
| `mutants` | Mutations on changed lines. `survived` means no test noticed the change in behavior. `covered: false` means no test runs the mutated code at all (a mutant can start on a line that runs while its block never does). Mutants on lines that are only a logging call (`console.log`, `logger.debug`, `info!`, `print`) are skipped, and the summary notes how many. | Add an assertion that pins the mutated behavior, often a boundary value. |
| `uncovered` | Changed executable lines that no test runs. | Add a test for that branch, or delete the code. |
| `smells` | Your review, below. Empty until you fill it in. | Rewrite the test. |

The summary lists surviving mutants on lines tests run, which point at weak assertions. Survivors on lines no test runs are collapsed, since `uncovered` and `unused` already report that code. Tests that fail at head are skipped by the revert check and listed as notes.

## Smell review

Review every test listed under `revert`. Tests named in the notes failed or were skipped at head, so they have no revert verdict and smells for them aren't kept on rerun; make them pass first. For each test, read the test and the production code it calls. Record at most one smell per test, the most specific that applies, as `{"test": "<id exactly as in revert>", "smell": "T1".."T6", "evidence": "<the line or fact that shows it>"}` in `smells`.

| ID | Smell | Examples | Not this smell |
|---|---|---|---|
| T1 | **No assertion.** The test calls code and checks nothing. | A body that only calls `parseDuration("5m")`. | The assertion lives in a helper the test calls (`assertParses(...)`), or the test uses `toThrow`, snapshots or `expect.assertions`. |
| T2 | **Tautology.** The assertion can't fail, given the test's own setup or the type system. | `expect(true).toBe(true)`, `expect(x).toBe(x)`, `toBeTruthy()` on an object the test built itself, `typeof` checks the types already guarantee. | `toBe(true)` or `toBe(false)` on a predicate whose result depends on the code under test. |
| T3 | **Asserts only on a mock.** The only checks are on a mock or stub the test set up (called-with, call counts, the stub's own return value), or an internal collaborator is replaced so the real behavior is never checked. | `vi.mock('./slugify')` and then `expect(slugify).toHaveBeenCalledWith(title)`. | A true boundary (time, randomness, network, an external API) is faked and the assertion is on the real code's output, for example a fake clock plus an exact expected value. |
| T4 | **Recomputed expected value.** The expected value is computed with the same formula as the implementation, so a wrong formula passes. | `const expected = Math.ceil(bytes / 1024)` when the code does exactly that. | Literal values, arithmetic on literals worked out by hand (`60 * 5`), or an independent oracle such as a simpler algorithm or a table of known answers. |
| T5 | **Passes on base.** The name claims new behavior but the inputs never reach it. This is triaged from `revert` entries with `still_passes`; don't repeat it in `smells`. | "retries on rate limit" where the stubbed server never returns 429. | A test whose name and inputs describe behavior that existed before the change and claim nothing new: a regression test for code the change rewrote. Accept it with that reason. |
| T6 | **Smoke only.** It checks only that the code doesn't throw or returns something. | `not.toThrow()`, `toBeDefined()`, `not.toBeNull()`, `length > 0`. | Asserting that a specific error is thrown (`toThrow(TypeError)`, `toThrow(/invalid unit/)`). |

Rules for the review:

- Use independent expected values and mock only true system boundaries, as in the `tdd` skill. A test that does both isn't a smell.
- Judge each test on its own lines. Don't flag a test because a neighbour in the same file uses a mock or fake timers.
- If a test has no smell, record nothing for it.
- A test can be a smell and `still_passes` at once (a test with no assertion passes everywhere). Record the smell in `smells` and give the `revert` entry the same fix.

## Blind adversarial pass (high-risk changes)

`prove.py` verifies lines that exist; it cannot mutate a check the implementer forgot to write. When a branch touches money, auth, state transitions, or on-chain programs, run a fresh **blind verifier subagent** following [references/blind-adversarial.md](references/blind-adversarial.md):

- Give the subagent only the spec, invariants, and `--base` public signatures, never the implementation diff.
- Have it write a standalone adversarial test file containing a seeded randomized stateful reference-model property test plus hostile boundary, authority, idempotency, and terminal-state tests.
- Run that file against the branch. Fix every real bug it exposes instead of weakening a valid spec test.

## Fix or accept every item

Every item in `unused`, `suppressions`, `revert` (`still_passes`), `mutants` (`survived`), `uncovered` and `smells` ends in one of two states:

- **Fixed.** Change the code or test, then rerun the check to show the item is gone.
- **Accepted.** Add `"accepted": "<specific reason>"` to the item in the JSON. Good reasons: "public API, re-exported from the package entry"; "pins parsing that existed before this change; not a feature claim"; "equivalent mutant: `>` and `>=` agree because the value is never 0". Not reasons: "fine", "low priority", "will fix later".

When you're only reporting and not changing the code (reviewing someone else's branch, or a fixture), leave real problems unaccepted and add `"fix": "<what to change>"`, smells included.

One root cause often shows up in several lists: unused code is also uncovered, and its mutants survive. Triage the root item (here, the `unused` entry) and give the dependent entries a `fix` or `accepted` that points at it, such as "removed with unused `formatLegacy`".

Rerunning `prove.py` with the same `--out` and `--base` keeps the triage: `accepted` on items that are still reported (matched by file and symbol, test id, mutant, or line; line-matched ones can land on a different item after an edit moves lines, so check them), `smells` on tests that are still new or changed, and the sections of checks you didn't rerun or that failed. The summary notes how many smells it kept; delete or redo any whose test you edited. `fix` notes on other items are dropped.

Finish with one line per check (counts, plus what was fixed and what was accepted) and the report path.
