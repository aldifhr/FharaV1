# Swift setup

The adapter (`scripts/adapters/swift.py`) works on SwiftPM packages: `--path` is the directory holding `Package.swift`. No Xcode project or simulator is involved. All builds share the package's own `.build`, so after the first build each step is incremental.

## Install

```bash
brew install periphery
```

Versions checked: Swift 6.1.2 (Xcode 16.4 toolchain), Periphery 3.8, Swift Testing (tests must use `import Testing`; the event stream that gives test ids and lines comes from it).

**Toolchain.** `swift` must be able to load `Package.swift`. When the selected Command Line Tools have a mismatched `libPackageDescription`, every manifest fails to link ("Invalid manifest", undefined `Package.__allocating_init`). Point the tools at Xcode for the run without changing the global selection:

```bash
DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer python3 <skill>/scripts/prove.py all --base <ref> --path <package>
```

The adapter stops with this hint when it sees "Invalid manifest".

## What each check runs

| Check | Tool | Notes |
|---|---|---|
| unused | `periphery scan --format json` | Keeps the `unused`, `assignOnlyProperty` and `unusedImport` hints; `redundantPublicAccessibility` is not unused code and is dropped. Public declarations are checked (no `--retain-public`), and test targets are indexed, so code only tests use counts as used. A changed file whose every top-level declaration is unused is reported once as `(file)`. |
| unused | `Package.swift` scan | A `.product(name: "X", ...)` dependency that no file under `Sources/` or `Tests/` imports. Periphery doesn't look at the manifest. |
| revert | `swift build --build-tests`, then `swift test --skip-build --event-stream-output-path ... --event-stream-version 0` | Test ids are `<file> > <suite...> > <function name>`. All test files build into one module, so in the base worktree a test file that fails to compile (it uses the new API) is moved aside, the build retried, and its tests count as `compile_only`. Put `@Test func` on one line, so the attribute isn't counted in the previous test's span. |
| mutate | `scripts/mutate_fallback.py` | No maintained Swift mutation tool is in Homebrew. The fallback mutator changes one changed line at a time (relational, boolean, `if` negation, `guard` forced to `false`, arithmetic, removing a call statement), rebuilds, and runs `swift test --skip-build`. A mutant that doesn't compile is dropped. Coverage runs first, so mutants on lines no test runs are reported as `survived`, `covered: false` without a build. `// prove-tests: no-mutate` on a line or the line above skips it. |
| coverage | `swift test --enable-code-coverage`, then `xcrun llvm-cov export -format=lcov` | Stored properties, protocol requirements and enum cases have no line entries, so they're never reported. |

## Known issues

- The source file is edited in place while a mutant runs and restored afterwards, also on errors. Don't edit the package while `mutate` runs.
- Each mutant costs one incremental build plus a test run, one to two seconds on a small package. Large changes produce many mutants; use `--max-mutants <N>`, `--mutate-only <glob>`, or `prove.py fast` when `all` gets slow.
- Both Swift Testing event streams and XCTest stdout (`Test Case '-[Module.Suite testName]' passed|failed`) are parsed by `run_tests`.
