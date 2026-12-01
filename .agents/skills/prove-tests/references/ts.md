# TypeScript / JavaScript setup

The adapter (`scripts/adapters/ts.py`) runs tools from `node_modules/.bin` in the project or a parent directory, so the project's own versions are used and the package manager doesn't matter.

## Install

```bash
pnpm add -D vitest @vitest/coverage-v8 @stryker-mutator/core @stryker-mutator/vitest-runner knip typescript
```

Versions checked: vitest 5.1, @vitest/coverage-v8 5.1, Stryker 10.1, knip 6.47, TypeScript 7.0, node 24.

## What each check runs

| Check | Tool | Notes |
|---|---|---|
| unused | `knip --reporter json` | Unused files, exports, types and dependencies. Entry points come from `package.json` (`exports`, `main`, `bin`) and knip's plugins. Exports of entry files are treated as public API, so add a `knip.json` with `entry` if yours isn't detected. |
| unused | `tsc --noEmit --noUnusedLocals` | Unused private functions, locals and imports, which knip doesn't report. Skipped without `tsconfig.json`. |
| revert | `vitest run --reporter=json --includeTaskLocation <changed test files>` | Test ids are `<file> > <describe> > <test>`. In the base worktree, a test file with a type error (per `tsc`) or one that fails to load counts as `compile_only`. |
| mutate | `stryker run <generated config>` | `mutate` is set to the changed line ranges (`file:start-end`). A project `stryker.config.json` is merged in; JS config files are ignored. |
| coverage | `vitest run --coverage.provider=v8 --coverage.reporter=lcov --coverage.include=<changed files>` | Type-only lines have no executable statements, so they're never reported. Files no test imports are still included. |

## Known issues the adapter works around

- **pnpm and Stryker plugins.** Stryker finds plugins by globbing `@stryker-mutator/*` next to its own install, which pnpm's strict layout hides. The adapter passes the runner's entry file in `appendPlugins`.
- **TypeScript 7.** The native compiler has no JS API, and Stryker's sandbox step that rewrites `tsconfig.json` `extends`/`references` paths calls it. With TS 7 or later the adapter sets `tsconfigFile` to a missing file, which skips that step. If your tsconfig `extends` a file outside the project, mutation runs may fail to compile; run from the directory that holds the base config instead.
- **`vitest.related`.** Stryker's lookup of tests related to the mutated files finds none when some changed files have no importer, then aborts. The adapter turns it off; per-test coverage still limits which tests run for each mutant.

## On a real project

Found on a React app (a Vite PWA with vitest unit tests and Playwright end-to-end specs):

- **Playwright specs.** When `playwright.config.*` or `@playwright/test` is present, the adapter passes `--exclude **/e2e/** --exclude **/*.spec.{ts,tsx,js,jsx}` to vitest automatically unless `.spec.` files were explicitly targeted. Conditional `test.skip(condition, reason)` guards are ignored by `suppress`; unconditional `test.skip("name", ...)` and `test.skip(true, ...)` are still flagged.
- **Failing tests stop mutation.** Stryker aborts when any test fails in its first run, including tests that only time out under its instrumentation (a `findBy*` on a lazily loaded screen, for example). Fix or skip them first, on base and head alike so the diff doesn't change.
- **Imports that leave the project.** The adapter scans for relative imports leaving `--path` (such as `../../../../api/src/...`) and automatically enables `inPlace: true` unless `stryker.config.json` already sets it. Don't edit or read the project's files while `inPlace` runs; if it is killed, restore them from `.stryker-tmp/` or with `git checkout`.
- **JSX noise.** `StringLiteral` and `TemplateLiteral` mutants on `className`, `style`, `aria-*`, and `data-testid` lines in `.tsx`/`.jsx` files are skipped automatically, and remaining literal survivors are grouped below logic/arithmetic/relational survivors in the summary.

## Monorepos

Run once per package, with `--path` set to the package directory. `node_modules` is linked into the revert worktree at every level where it exists.
