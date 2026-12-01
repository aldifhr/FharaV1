# Rust setup

The adapter (`scripts/adapters/rust.py`) runs cargo and cargo subcommands from `--path`, which should be the directory holding the package's `Cargo.toml`.

## Install

```bash
rustup component add clippy llvm-tools-preview
cargo install cargo-mutants cargo-machete cargo-llvm-cov
```

Versions checked: rustc 1.100, cargo-mutants 27.1, cargo-machete 0.10.1, cargo-llvm-cov 0.9.2.

## What each check runs

| Check | Tool | Notes |
|---|---|---|
| unused | `cargo clippy --all-targets --message-format=json` | Keeps the `dead_code` and `unused_*` lints (not `unused_must_use`). A `pub fn` is only reported when nothing outside the crate can reach it, for example in a private module with no `pub use`. Code used only by tests is reported from the non-test build. |
| unused | `cargo machete` | Dependencies no source file names. The line is the one that declares the dependency in `Cargo.toml`. |
| unused | module tree walk | A changed `.rs` file that no target reaches through `mod name;` declarations is never compiled, so it's reported as `(file)`. Follows `#[path]`, but not `mod name;` nested inside an inline `mod { }`. |
| revert | `cargo test --no-fail-fast <--lib / --test name / --bin name>` | One run per target that holds a requested file, so one target failing to build doesn't hide the others. Test ids are `<file> > <inline modules> > <fn name>`, such as `src/cart.rs > tests > adds_tax` or `tests/coupons.rs > rejects_expired`. A target that doesn't build counts its files as `compile_only`. |
| revert | `inline_tests` hook | Finds `#[cfg(test)]` followed by `mod name {`, closed by the first `}` line at the attribute's indent (rustfmt layout). The core swaps that block into the base file. |
| mutate | `cargo mutants --in-diff <diff>` | The diff is generated from the changed line ranges. `#[mutants::skip]` and `#[cfg(test)]` code are never mutated; the suppress check reports new `#[mutants::skip]` lines. Mutants that don't build (Unviable) are dropped. |
| coverage | `cargo llvm-cov --lcov` | Lines inside inline test modules are left out. Type-only lines (struct fields, trait method signatures) have no coverage entry. |

## Things to know

- **Inline test modules and compile_only.** During `revert`, if one inline `#[cfg(test)]` function calls an API that doesn't exist at base, the adapter temporarily strips only the non-compiling `#[test]` function inside the disposable revert worktree and reruns `cargo test --lib` so the remaining inline tests still get real `failed` or `still_passes` verdicts.
- **Boundary weakening (`>=` and `<=`).** Because `cargo-mutants` only replaces `>=` with `<` and `<=` with `>`, the adapter runs a targeted boundary-only pass from `mutate_fallback.py` (`>= -> >`, `<= -> <`) on changed non-test lines containing `>=` or `<=`.
- **Macros aren't mutated.** cargo-mutants doesn't mutate inside macro calls, so `eprintln!`, `log::debug!` and `assert!` lines produce no mutants. The core's logging-line skip covers other tools.
- **Workspaces.** Run once per member package, with `--path` at the member. Mutation and coverage paths assume the package is the workspace root; in a larger workspace, check that the file paths in the report line up.
- **Shared target directory.** The revert worktree links the checkout's `target/` so dependencies aren't rebuilt. The base crate builds under a different path, so it doesn't evict the head build.
