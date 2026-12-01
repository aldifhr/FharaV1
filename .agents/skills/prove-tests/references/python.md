# Python setup

The adapter (`scripts/adapters/python.py`) runs every tool from the project's virtualenv: `.venv`, `venv`, or `$VIRTUAL_ENV`, in that order. The core runs on the system `python3` (3.9 or later); small helper scripts run inside the virtualenv.

## Install

```bash
uv venv -p 3.12
uv add --dev pytest coverage mutmut ruff vulture
```

Versions checked: Python 3.12, pytest 9.2, coverage 7.17, mutmut 3.8.1, ruff 0.17, vulture 2.16.

## What each check runs

| Check | Tool | Notes |
|---|---|---|
| unused | `ruff check --select F401,F841` | Unused imports and local variables. |
| unused | `vulture .` | Unused functions, classes, methods and attributes. Test files are scanned too, so code that only tests use isn't reported. Names in `__all__` count as used. A `[tool.vulture]` table in `pyproject.toml` applies. |
| unused | import scan | A changed module inside a package that no file imports is reported as `(file)`. Test files, `conftest.py`, `__init__.py`, `__main__.py` and modules named in `[project.scripts]` are entry points. Dynamic imports (`importlib.import_module`, plugin entry points) aren't seen. |
| unused | import scan | Each `[project] dependencies` entry is mapped to its import names with `importlib.metadata.packages_distributions()` in the virtualenv, falling back to the name with `-` as `_`. A dependency none of whose names is imported anywhere is reported. Optional dependencies and dependency groups aren't checked. |
| revert | `pytest` with a recording plugin | Test ids are the pytest node id with `::` as ` > `, such as `tests/test_cart.py > TestTotals > test_adds_tax`. Runs with `--continue-on-collection-errors`; a test file that fails to collect at base (usually an import of something new) counts as `compile_only`. |
| mutate | `mutmut run` | Runs in a scratch copy of the project with `only_mutate` set to the changed files, so `mutants/` never lands in the project. Each mutant's line comes from its diff. `# pragma: no mutate` is honored; the suppress check reports new ones. mutmut only mutates code inside functions. |
| coverage | `coverage run -m pytest` + `coverage json` | Limited to the changed files with `--include`. A file no test imports isn't measured, so it isn't reported as uncovered; `unused` reports it instead. |

## Things to know

- **Import paths.** Tests must import the code from the checkout, not from an installed copy. With a `src/` layout, set `pythonpath = ["src"]` in `[tool.pytest.ini_options]`, or don't install the project (`[tool.uv] package = false`). An editable install points at the main checkout, so the revert run would import head code instead of base code.
- **mutmut and module names.** mutmut maps `src/pkg/mod.py` to `pkg.mod` and matches tests by that name, so tests must import `pkg.mod`, not `mod` through a `pythonpath` entry pointing inside the package.
- **Error messages.** mutmut wraps string literals in `XX...XX`, so `pytest.raises(..., match="whole number")` doesn't kill a mutant of the message. Anchor the pattern (`match="^...$"`) when the message matters, or accept the survivor.
- **The revert worktree** links the checkout's virtualenv.
- **Zero-dependency fallback.** If no virtualenv exists, the adapter falls back to system `python3`. If `pytest` is absent, `run_tests` runs a built-in `unittest` recorder. If `mutmut` is absent or breaks with an `ImportError` on a newer version, `mutate` falls back to `mutate_fallback.py`. Missing `ruff`, `vulture`, or `coverage` are skipped cleanly while AST `import-scan` still runs.
