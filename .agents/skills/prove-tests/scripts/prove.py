#!/usr/bin/env python3
"""Diff-scoped checks that new code is used and that its tests prove it.

Subcommands: unused, suppress, revert, mutate, coverage, fast, all, doctor, triage.
`fast` runs unused, suppress, revert, and coverage (skipping slow mutation).
Every check compares git merge-base(base, HEAD) (or exact --base with --exact-base)
against the working tree of the repo containing --path.
"""
from __future__ import annotations

import argparse
import fnmatch
import hashlib
import importlib
import inspect
import json
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import time
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parent
sys.path.insert(0, str(SCRIPTS))
sys.dont_write_bytecode = True  # keep the installed skill folder clean

LANG_MARKERS = [
    ("rust", "Cargo.toml"),
    ("swift", "Package.swift"),
    ("python", "pyproject.toml"),
    ("python", "setup.py"),
    ("ts", "package.json"),
]
CHECKS = ["unused", "suppress", "revert", "mutate", "coverage"]
FAST_CHECKS = ["unused", "suppress", "revert", "coverage"]
SUPPRESSIONS = [
    ("mutation", re.compile(r"Stryker\s+disable|pragma:\s*no\s+mutate|mutants::skip|prove-tests:\s*no-mutate")),
    ("coverage", re.compile(r"(istanbul|c8|v8)\s+ignore|pragma:\s*no\s+cover|LCOV_EXCL|coverage\s*\(\s*off\s*\)")),
    ("unused", re.compile(
        r"eslint-disable.*no-unused|@ts-nocheck|@ts-ignore\b|@ts-expect-error\s*$"
        r"|biome-ignore\b|#\s*type:\s*ignore\b|pyright:\s*ignore\b|swiftlint:disable\b"
        r"|#!?\[(allow|expect)\([^)]*(dead_code|unused|clippy::)|#\s*noqa\b|periphery:ignore"
    )),
    ("test-skip", re.compile(
        r"\b(it|test|describe)\.(todo|only)\b"
        r"|\b(it|test|describe)\.skip\s*(?:\(\s*(?:[\"'`)]|true\b)|\.(?:each|concurrent)\b)"
        r"|\bx(it|describe)\("
        r"|#\[ignore\b"
        r"|(pytest\.mark|unittest)\.(skip|xfail)"
        r"|XCTSkip"
        r"|\.disabled\("
    )),
]
CONFIG_FILE = re.compile(r"(^|/)(stryker\.\w+\.\w+|knip\.jsonc?|\.?knip\.\w+|vitest\.config\.\w+|vite\.config\.\w+|"
                         r"mutants\.toml|pyproject\.toml|setup\.cfg|\.coveragerc|\.periphery\.ya?ml)$")
CONFIG_EXCLUDE = re.compile(r"\b(exclude\w*|ignore\w*|skip\w*|omit)\b", re.IGNORECASE)
PYPROJECT_TOOL_SECTIONS = re.compile(r"^\[tool\.(ruff|coverage|vulture|pytest|mutmut)\b")
TEST_SUPPORT_PATH = re.compile(
    r"(^|/)(test-utils|testing|fixtures|__mocks__|test_helpers?|helpers)/|\.(fixture|mock)\.[cm]?[jt]sx?$"
)
ARID = re.compile(r"^\s*(await\s+)?(console\.(log|debug|info|warn|error|trace)|(self\.)?(logger|log|logging)\.\w+|"
                  r"os_log|NSLog|debugPrint|print|(log::|tracing::)?(trace|debug|info|warn|error)!|e?println!|e?print!|dbg!)\s*\(")
ARID_UI = re.compile(
    r"^\s*(className|style|aria-[a-z-]+|data-testid|placeholder|alt|title)\s*=\s*[\"'`{]"
)
UI_SOURCE_EXT = (".tsx", ".jsx")
LOW_SIGNAL_MUTATORS = re.compile(r"^(StringLiteral|TemplateLiteral|ObjectLiteral|ArrayDeclaration):")
CLOSER = re.compile(r"^[\s})\];,]*$")
BANNED_ACCEPT_REASONS = {
    "fine", "ok", "okay", "later", "todo", "tbd", "n/a", "na", "ignore", "ignored",
    "low priority", "will fix later", "fix later", "wontfix", "acceptable",
}
FINDINGS = {
    "unused": lambda i: True,
    "suppressions": lambda i: True,
    "revert": lambda i: i["result"] == "still_passes",
    "mutants": lambda i: i["status"] == "survived",
    "uncovered": lambda i: True,
    "smells": lambda i: True,
}


def git(repo: Path, *args: str) -> str:
    result = subprocess.run(["git", "-C", str(repo), *args], capture_output=True, text=True)
    if result.returncode != 0:
        raise RuntimeError(f"git {' '.join(args)} failed: {result.stderr.strip()}")
    return result.stdout


def resolve_base_commit(project: Path, base: str, exact_base: bool = False) -> str:
    """Resolve merge-base(base, HEAD) by default so upstream advances on main don't pollute the diff."""
    verified = git(project, "rev-parse", "--verify", "--quiet", f"{base}^{{commit}}").strip()
    if exact_base:
        return verified
    try:
        return git(project, "merge-base", verified, "HEAD").strip()
    except RuntimeError:
        return verified


def line_hash(project: Path, rel: str, line_no: int | None) -> str:
    if not line_no:
        return ""
    path = project / rel
    if not path.is_file():
        return ""
    lines = path.read_text(errors="replace").splitlines()
    if line_no < 1 or line_no > len(lines):
        return ""
    norm = " ".join(lines[line_no - 1].split())
    return hashlib.sha256(norm.encode("utf-8")).hexdigest()[:12]


def is_valid_accept_reason(reason: object) -> bool:
    if not isinstance(reason, str):
        return False
    cleaned = " ".join(reason.strip().split())
    if len(cleaned) < 12:
        return False
    return cleaned.lower().rstrip(".!") not in BANNED_ACCEPT_REASONS


def changed_lines(project: Path, base: str) -> dict[str, set[int]]:
    """Map each changed file (relative to project) to its added or modified line numbers."""
    changed: dict[str, set[int]] = {}
    current = None
    for line in git(project, "-c", "core.quotePath=false", "diff", "--relative", "-U0", "--no-color", "--no-ext-diff",
                    "--src-prefix=a/", "--dst-prefix=b/", base).splitlines():
        if line.startswith("+++ "):
            current = None if line == "+++ /dev/null" else line[6:].rstrip("\t")
            if current is not None:
                changed.setdefault(current, set())
        elif line.startswith("@@") and current is not None:
            match = re.match(r"@@ -\S+ \+(\d+)(?:,(\d+))? @@", line)
            start, count = int(match.group(1)), int(match.group(2) or 1)
            changed[current].update(range(start, start + count))
    for rel in git(project, "-c", "core.quotePath=false", "ls-files", "--others", "--exclude-standard").splitlines():
        if not (project / rel).is_file():
            continue
        changed[rel] = set(range(1, len((project / rel).read_text(errors="replace").splitlines()) + 1))
    return changed


def line_ranges(lines: set[int]) -> list[tuple[int, int]]:
    ranges: list[tuple[int, int]] = []
    for n in sorted(lines):
        if ranges and n == ranges[-1][1] + 1:
            ranges[-1] = (ranges[-1][0], n)
        else:
            ranges.append((n, n))
    return ranges


def matches_globs(rel: str, patterns: list[str]) -> bool:
    return any(fnmatch.fnmatch(rel, p) for p in patterns)


def check_unused(adapter, project: Path, changed: dict[str, set[int]], tmp: Path) -> list[dict]:
    found = []
    seen = set()
    for item in adapter.unused(project, changed, tmp):
        lines = changed.get(item["file"])
        if lines is None or (item.get("line") is not None and item["line"] not in lines):
            continue
        key = (item["file"], item["symbol"])
        if key not in seen:
            seen.add(key)
            found.append({
                "file": item["file"],
                "symbol": item["symbol"],
                "tool": item["tool"],
                "line": item.get("line"),
                "line_hash": line_hash(project, item["file"], item.get("line")),
            })
    return found


def _pyproject_tool_lines(source: list[str]) -> set[int]:
    """Return 1-based line numbers inside linter/test tool sections of pyproject.toml."""
    in_tool = False
    allowed: set[int] = set()
    for idx, ln in enumerate(source, 1):
        stripped = ln.strip()
        if stripped.startswith("[") and not stripped.startswith("[["):
            in_tool = bool(PYPROJECT_TOOL_SECTIONS.match(stripped))
            continue
        if in_tool:
            allowed.add(idx)
    return allowed


def check_suppress(adapter, project: Path, changed: dict[str, set[int]]) -> list[dict]:
    found = []
    for rel, lines in sorted(changed.items()):
        path = project / rel
        is_config = bool(CONFIG_FILE.search(rel))
        if not lines or not path.is_file() or not (is_config or adapter.is_source_file(rel)):
            continue
        source = path.read_text(errors="replace").splitlines()
        tool_lines = _pyproject_tool_lines(source) if rel.endswith("pyproject.toml") else None
        for n in sorted(lines):
            text = source[n - 1] if n <= len(source) else ""
            kind = next((k for k, pattern in SUPPRESSIONS if pattern.search(text)), None)
            if kind is None and is_config and CONFIG_EXCLUDE.search(text):
                if tool_lines is None or n in tool_lines:
                    kind = "config"
            if kind:
                found.append({"file": rel, "line": n, "kind": kind, "text": text.strip()[:160]})
    return found


def check_revert(adapter, project: Path, base: str, changed: dict[str, set[int]], tmp: Path) -> tuple[list[dict], list[str]]:
    """Run the new or changed tests against production code restored to base."""
    notes = []
    test_lines = {f: changed[f] for f in changed if adapter.is_test_file(f) and (project / f).exists()}
    inline_tests = getattr(adapter, "inline_tests", None)
    inline: dict[str, list[tuple[int, int]]] = {}
    for rel, lines in changed.items():
        if inline_tests and rel not in test_lines and adapter.is_source_file(rel) and (project / rel).exists():
            spans = inline_tests((project / rel).read_text(errors="replace"))
            in_tests = {n for n in lines if any(a <= n <= b for a, b in spans)}
            if in_tests:
                inline[rel], test_lines[rel] = spans, in_tests
    test_files = sorted(test_lines)
    if not test_files:
        return [], notes
    head = adapter.run_tests(project, test_files, tmp / "revert-head")

    targets = []
    for rel in test_files:
        source = (project / rel).read_text(errors="replace").splitlines()
        tests = sorted((t for t in head["tests"] if t["file"] == rel), key=lambda t: t["line"])
        for i, test in enumerate(tests):
            end = tests[i + 1]["line"] - 1 if i + 1 < len(tests) else len(source)
            while end > test["line"] and CLOSER.match(source[end - 1]):
                end -= 1
            if not test_lines[rel] & set(range(test["line"], end + 1)):
                continue
            if test["status"] == "passed":
                targets.append(test)
            else:
                notes.append(f"skipped revert for {test['id']}: it is {test['status']} at head")
    if not targets:
        return [], notes

    repo = Path(git(project, "rev-parse", "--show-toplevel").strip())
    rel_project = project.resolve().relative_to(repo.resolve())
    worktree = tmp / "revert-worktree"
    git(repo, "worktree", "add", "--detach", "--quiet", str(worktree), base)

    def cleanup_worktree() -> None:
        if worktree.exists():
            subprocess.run(["git", "-C", str(repo), "worktree", "remove", "--force", str(worktree)], capture_output=True)

    prev_handlers: dict[int, object] = {}

    def handle_signal(signum: int, frame: object) -> None:
        cleanup_worktree()
        raise KeyboardInterrupt(f"interrupted by signal {signum}")

    for sig in (signal.SIGTERM, signal.SIGINT):
        try:
            prev_handlers[sig] = signal.getsignal(sig)
            signal.signal(sig, handle_signal)
        except (ValueError, OSError):
            pass

    try:
        wt_project = worktree / rel_project
        # Copy changed test support helpers/fixtures so new test helper imports don't degrade tests to compile_only.
        for rel in changed:
            if rel not in test_files and TEST_SUPPORT_PATH.search(rel) and (project / rel).is_file():
                (wt_project / rel).parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(project / rel, wt_project / rel)

        for rel in test_files:
            if rel in inline:
                if (wt_project / rel).is_file():
                    head_lines = (project / rel).read_text(errors="replace").splitlines(keepends=True)
                    base_text = (wt_project / rel).read_text(errors="replace")
                    drop = {n for a, b in inline_tests(base_text) for n in range(a, b + 1)}
                    kept = [line for n, line in enumerate(base_text.splitlines(keepends=True), 1) if n not in drop]
                    added = [line for a, b in inline[rel] for line in ["\n", *head_lines[a - 1:b]]]
                    (wt_project / rel).write_text("".join(kept + added))
                continue
            (wt_project / rel).parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(project / rel, wt_project / rel)
        adapter.prepare_worktree(repo, worktree, str(rel_project))
        run_params = inspect.signature(adapter.run_tests).parameters
        if "isolate_compile_errors" in run_params:
            reverted = adapter.run_tests(wt_project, test_files, tmp / "revert-base", isolate_compile_errors=True)
        else:
            reverted = adapter.run_tests(wt_project, test_files, tmp / "revert-base")
    finally:
        cleanup_worktree()
        for sig, prev in prev_handlers.items():
            try:
                signal.signal(sig, prev)  # type: ignore[arg-type]
            except (ValueError, OSError):
                pass

    status = {t["id"]: t["status"] for t in reverted["tests"]}
    results = []
    for test in targets:
        new_error = test["file"] in reverted["compile_errors"] and test["file"] not in head["compile_errors"]
        if new_error or test["id"] not in status:
            result = "compile_only"
        elif status[test["id"]] == "passed":
            result = "still_passes"
        else:
            result = "failed"
        results.append({"test": test["id"], "result": result})
    return results, notes


def is_arid_ui_mutant(rel: str, source_line: str, mutation: str) -> bool:
    if not rel.endswith(UI_SOURCE_EXT):
        return False
    if ARID_UI.match(source_line) and LOW_SIGNAL_MUTATORS.match(mutation):
        return True
    return False


def is_low_signal_mutant(m: dict) -> bool:
    return bool(LOW_SIGNAL_MUTATORS.match(str(m.get("mutation", ""))))


def check_mutate(
    adapter,
    project: Path,
    changed: dict[str, set[int]],
    tmp: Path,
    mutate_only: list[str] | None = None,
    mutate_exclude: list[str] | None = None,
    max_mutants: int | None = None,
) -> tuple[list[dict], list[str]]:
    targets = {}
    for f, lines in changed.items():
        if not (lines and adapter.is_source_file(f) and not adapter.is_test_file(f)):
            continue
        if mutate_only and not matches_globs(f, mutate_only):
            continue
        if mutate_exclude and matches_globs(f, mutate_exclude):
            continue
        targets[f] = line_ranges(lines)
    if not targets:
        return [], []
    mutate_params = inspect.signature(adapter.mutate).parameters
    if "max_mutants" in mutate_params:
        mutants = adapter.mutate(project, targets, tmp / "mutate", max_mutants=max_mutants)
    else:
        mutants = adapter.mutate(project, targets, tmp / "mutate")
    sources = {f: (project / f).read_text(errors="replace").splitlines() for f in targets}
    kept, arid, arid_ui = [], 0, 0
    for m in mutants:
        if m["line"] not in changed.get(m["file"], set()):
            continue
        source = sources.get(m["file"], [])
        src_line = source[m["line"] - 1] if m["line"] <= len(source) else ""
        if src_line and ARID.match(src_line):
            arid += 1
            continue
        if src_line and is_arid_ui_mutant(m["file"], src_line, str(m.get("mutation", ""))):
            arid_ui += 1
            continue
        m["line_hash"] = hashlib.sha256(" ".join(src_line.split()).encode("utf-8")).hexdigest()[:12] if src_line else ""
        kept.append(m)
    notes = []
    if arid:
        notes.append(f"skipped {arid} mutants on logging-only lines")
    if arid_ui:
        notes.append(f"skipped {arid_ui} mutants on JSX style/copy attributes")
    return sorted(kept, key=lambda m: (m["file"], m["line"], m["mutation"])), notes


def check_coverage(adapter, project: Path, changed: dict[str, set[int]], tmp: Path) -> list[dict]:
    files = sorted(f for f, lines in changed.items() if lines and adapter.is_source_file(f) and not adapter.is_test_file(f))
    if not files:
        return []
    hits = adapter.coverage(project, files, tmp / "coverage")
    return [
        {"file": f, "line": n, "line_hash": line_hash(project, f, n)}
        for f in files
        for n in sorted(changed[f])
        if hits.get(f, {}).get(n) == 0
    ]


def accepted_note(item: dict) -> str:
    return f" (accepted: {item['accepted']})" if item.get("accepted") else ""


def summarize(report: dict) -> str:
    meta = report["meta"]
    out = [f"# prove-tests: {meta['path']} vs {meta['base']} ({meta['lang']}, {meta['elapsed_seconds']}s)", ""]
    for check, error in meta["errors"].items():
        out.append(f"**{check} check failed:** {error}")
    if meta.get("open_items"):
        out.append(f"**{meta['open_items']} items are neither fixed nor accepted.**")
    for note in meta["notes"]:
        out.append(f"- note: {note}")
    if meta["errors"] or meta["notes"] or meta.get("open_items"):
        out.append("")

    if "unused" in report:
        out.append(f"## Unused code added ({len(report['unused'])})")
        for u in report["unused"]:
            where = f"{u['file']}:{u['line']}" if u["line"] else u["file"]
            out.append(f"- {where} `{u['symbol']}` ({u['tool']}){accepted_note(u)}")
        out.append("")

    if "suppressions" in report:
        out.append(f"## Check suppressions added ({len(report['suppressions'])})")
        out.extend(f"- {i['file']}:{i['line']} {i['kind']}: `{i['text']}`{accepted_note(i)}" for i in report["suppressions"])
        out.append("")

    if "revert" in report:
        weak = [r for r in report["revert"] if r["result"] == "still_passes"]
        counts = {k: sum(r["result"] == k for r in report["revert"]) for k in ("failed", "still_passes", "compile_only")}
        out.append(f"## Tests that still pass with the change reverted ({len(weak)})")
        out.append(f"Checked {len(report['revert'])} new or changed tests: {counts['failed']} failed, "
                   f"{counts['compile_only']} compile_only, {counts['still_passes']} still_passes.")
        out.extend(f"- {r['test']}{accepted_note(r)}" for r in weak)
        out.append("")

    uncovered = {(u["file"], u["line"]) for u in report.get("uncovered", [])}
    if "mutants" in report:
        survived = [m for m in report["mutants"] if m["status"] == "survived"]
        killed = sum(m["status"] == "killed" for m in report["mutants"])
        unrun = [m for m in survived if not m.get("covered", True) or (m["file"], m["line"]) in uncovered]
        run_by_tests = [m for m in survived if m not in unrun]
        high_signal = [m for m in run_by_tests if not is_low_signal_mutant(m)]
        low_signal = [m for m in run_by_tests if is_low_signal_mutant(m)]
        out.append(f"## Mutants no test kills ({len(survived)} of {len(report['mutants'])}; {killed} killed)")
        out.append(f"{len(run_by_tests)} on lines tests run (weak assertions):")
        out.extend(f"- {m['file']}:{m['line']} {m['mutation']}{accepted_note(m)}" for m in high_signal)
        if low_signal:
            out.append(f"Low-signal literal survivors ({len(low_signal)}):")
            out.extend(f"- {m['file']}:{m['line']} {m['mutation']}{accepted_note(m)}" for m in low_signal)
        if unrun:
            per_file: dict[str, list[int]] = {}
            for m in unrun:
                per_file.setdefault(m["file"], []).append(m["line"])
            out.append(f"{len(unrun)} on code no test runs: " + ", ".join(
                f"{f} ({len(lines)}, lines {min(lines)}-{max(lines)})" for f, lines in sorted(per_file.items())))
        out.append("")

    if "uncovered" in report:
        out.append(f"## Changed lines no test runs ({len(report['uncovered'])})")
        by_file: dict[str, set[int]] = {}
        for u in report["uncovered"]:
            by_file.setdefault(u["file"], set()).add(u["line"])
        for f, lines in sorted(by_file.items()):
            spans = ", ".join(str(a) if a == b else f"{a}-{b}" for a, b in line_ranges(lines))
            out.append(f"- {f}: {spans}")
        out.append("")

    if "smells" in report:
        out.append(f"## Test smells ({len(report['smells'])})")
        if not report["smells"] and not meta.get("smells_reviewed"):
            out.append("Not reviewed yet. Review the new and changed tests with the SKILL.md checklist and run `prove.py triage --out <report> --mark-smells-reviewed`.")
        elif not report["smells"]:
            out.append("Reviewed: no test smells recorded.")
        out.extend(f"- {s['test']}: {s['smell']} ({s['evidence']}){accepted_note(s)}" for s in report["smells"])
    return "\n".join(out).rstrip() + "\n"


def detect_lang(project: Path, override: str | None) -> str:
    lang = override or next((name for name, marker in LANG_MARKERS if (project / marker).exists()), None)
    if lang is None or not (SCRIPTS / "adapters" / f"{lang}.py").exists():
        sys.exit(f"prove.py: no adapter for {project} (lang={lang}); pass --lang")
    return lang


def cmd_doctor(project: Path, lang_override: str | None) -> int:
    lang = detect_lang(project, lang_override)
    checks: list[tuple[str, bool, str, bool]] = []  # (name, ok, hint, required)
    checks.append(("git", shutil.which("git") is not None, "install git", True))

    if lang == "ts":
        def has_nb(name: str) -> bool:
            return any((d / "node_modules" / ".bin" / name).exists() for d in [project, *project.parents])
        checks += [
            ("vitest", has_nb("vitest"), "pnpm add -D vitest", True),
            ("knip", has_nb("knip"), "pnpm add -D knip", True),
            ("tsc", has_nb("tsc"), "pnpm add -D typescript", False),
            ("stryker", has_nb("stryker"), "pnpm add -D @stryker-mutator/core @stryker-mutator/vitest-runner", False),
        ]
    elif lang == "rust":
        checks += [
            ("cargo", shutil.which("cargo") is not None, "install rustup", True),
            ("cargo-machete", shutil.which("cargo-machete") is not None, "cargo install cargo-machete", True),
            ("cargo-mutants", shutil.which("cargo-mutants") is not None, "cargo install cargo-mutants", False),
            ("cargo-llvm-cov", shutil.which("cargo-llvm-cov") is not None, "cargo install cargo-llvm-cov", False),
        ]
    elif lang == "python":
        from adapters import python as py_adapter
        checks += [
            ("python", bool(py_adapter.python_exe(project)), "install python3", True),
            ("pytest", py_adapter.has_module(project, "pytest"), "uv add --dev pytest (falls back to unittest)", False),
            ("ruff", bool(py_adapter.find_tool(project, "ruff")), "uv add --dev ruff", False),
            ("vulture", bool(py_adapter.find_tool(project, "vulture")), "uv add --dev vulture", False),
            ("mutmut", bool(py_adapter.find_tool(project, "mutmut")), "uv add --dev mutmut (falls back to mutate_fallback)", False),
            ("coverage", bool(py_adapter.find_tool(project, "coverage")), "uv add --dev coverage", False),
        ]
    elif lang == "swift":
        checks += [
            ("swift", shutil.which("swift") is not None, "install Xcode / Swift toolchain", True),
            ("periphery", shutil.which("periphery") is not None, "brew install periphery", True),
            ("xcrun", shutil.which("xcrun") is not None, "install Xcode command line tools", False),
        ]

    missing_required = False
    print(f"prove.py doctor ({lang}, {project}):")
    for name, ok, hint, required in checks:
        tag = "OK" if ok else ("MISSING (required)" if required else "MISSING (optional)")
        print(f"  [{tag:18}] {name}" + ("" if ok else f" -> {hint}"))
        if required and not ok:
            missing_required = True
    return 1 if missing_required else 0


def cmd_triage(args: argparse.Namespace) -> int:
    if not args.out:
        sys.exit("prove.py triage requires --out <report.json>")
    out_path = Path(args.out)
    if not out_path.is_file():
        sys.exit(f"prove.py triage: report not found: {out_path}")
    report = json.loads(out_path.read_text(encoding="utf-8"))
    meta = report.setdefault("meta", {})

    if args.accept:
        if not is_valid_accept_reason(args.reason):
            sys.exit(
                "prove.py triage: --reason must be a specific explanation (>=12 chars and not a placeholder like 'fine' or 'later')"
            )
        section, sep, needle = args.accept.partition(":")
        if not sep or section not in FINDINGS:
            sys.exit(f"prove.py triage: --accept must be <section>:<substring_or_index> where section is one of {sorted(FINDINGS)}")
        items = report.get(section, [])
        matched = 0
        if needle.isdigit():
            idx = int(needle)
            if 0 <= idx < len(items):
                items[idx]["accepted"] = args.reason.strip()
                matched = 1
        else:
            for item in items:
                blob = json.dumps(item, sort_keys=True)
                if needle in blob and FINDINGS[section](item):
                    item["accepted"] = args.reason.strip()
                    matched += 1
        if matched == 0:
            sys.exit(f"prove.py triage: no finding in '{section}' matched '{needle}'")
        print(f"Accepted {matched} item(s) in '{section}'.")

    if args.add_smell:
        if not args.smell or not is_valid_accept_reason(args.evidence):
            sys.exit("prove.py triage: --add-smell requires --smell T1..T6 and specific --evidence (>=12 chars)")
        smells = report.setdefault("smells", [])
        smells = [s for s in smells if s.get("test") != args.add_smell]
        smells.append({"test": args.add_smell, "smell": args.smell, "evidence": args.evidence.strip()})
        report["smells"] = smells
        meta["smells_reviewed"] = True
        print(f"Recorded smell {args.smell} for {args.add_smell}.")

    if args.mark_smells_reviewed:
        report.setdefault("smells", [])
        meta["smells_reviewed"] = True
        print("Marked smells_reviewed = true.")

    summary = summarize(report)
    out_path.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    out_path.with_suffix(".md").write_text(summary, encoding="utf-8")
    return 0


def _merge_triage(report: dict, previous: dict) -> None:
    keys = {
        "unused": lambda i: (i["file"], i["symbol"]),
        "suppressions": lambda i: (i["file"], i["line"], i["text"]),
        "revert": lambda i: i["test"],
        "mutants": lambda i: (i["file"], i.get("line_hash") or i["line"], i["mutation"]),
        "uncovered": lambda i: (i["file"], i.get("line_hash") or i["line"]),
    }
    fallback_keys = {
        "mutants": lambda i: (i["file"], i["line"], i["mutation"]),
        "uncovered": lambda i: (i["file"], i["line"]),
    }
    for section, key in keys.items():
        accepted = {key(i): i["accepted"] for i in previous.get(section, []) if i.get("accepted")}
        fb_key = fallback_keys.get(section)
        fb_accepted = {fb_key(i): i["accepted"] for i in previous.get(section, []) if i.get("accepted")} if fb_key else {}
        for item in report.get(section, []):
            if key(item) in accepted:
                item["accepted"] = accepted[key(item)]
            elif fb_key and fb_key(item) in fb_accepted:
                item["accepted"] = fb_accepted[fb_key(item)]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("command", choices=CHECKS + ["fast", "all", "doctor", "triage"])
    parser.add_argument("--base", help="git ref with the code before the change")
    parser.add_argument("--exact-base", action="store_true", help="diff against exact --base instead of merge-base(base, HEAD)")
    parser.add_argument("--path", default=".", help="project directory to check (default: .)")
    parser.add_argument("--out", help="write the JSON report here and the summary next to it as .md")
    parser.add_argument("--lang", help="adapter to use; detected from project files when omitted")
    parser.add_argument("--mutate-only", action="append", default=[], help="glob restricting files included in mutate")
    parser.add_argument("--mutate-exclude", action="append", default=[], help="glob excluding files from mutate")
    parser.add_argument("--max-mutants", type=int, default=None, help="cap executed mutants in fallback mutator")
    parser.add_argument("--strict", action="store_true", help="exit 2 if any finding is neither fixed nor accepted")
    # Triage flags
    parser.add_argument("--accept", help="triage: <section>:<index_or_substring> to accept")
    parser.add_argument("--reason", default="", help="triage: specific reason for --accept")
    parser.add_argument("--add-smell", help="triage: test id to record a smell for")
    parser.add_argument("--smell", choices=["T1", "T2", "T3", "T4", "T5", "T6"], help="triage: smell code")
    parser.add_argument("--evidence", default="", help="triage: evidence for --add-smell")
    parser.add_argument("--mark-smells-reviewed", action="store_true", help="triage: attest that smell review was completed")
    args = parser.parse_args()

    project = Path(args.path).resolve()
    if args.command == "doctor":
        sys.exit(cmd_doctor(project, args.lang))
    if args.command == "triage":
        sys.exit(cmd_triage(args))
    if not args.base:
        sys.exit("prove.py: --base is required")

    resolved_base = resolve_base_commit(project, args.base, exact_base=args.exact_base)
    lang = detect_lang(project, args.lang)
    adapter = importlib.import_module(f"adapters.{lang}")

    started = time.monotonic()
    changed = changed_lines(project, resolved_base)
    report: dict = {}
    meta = {
        "base": args.base,
        "resolved_base": resolved_base,
        "path": args.path,
        "resolved_path": str(project),
        "lang": lang,
        "head": git(project, "rev-parse", "--short", "HEAD").strip(),
        "changed_files": len(changed),
        "timings": {},
        "errors": {},
        "notes": [],
    }
    if args.command == "all":
        checks = CHECKS
    elif args.command == "fast":
        checks = FAST_CHECKS
    else:
        checks = [args.command]
    with tempfile.TemporaryDirectory(prefix="prove-tests-") as tmp_name:
        tmp = Path(tmp_name)
        for check in checks:
            check_started = time.monotonic()
            print(f"prove.py: running {check}", file=sys.stderr)
            try:
                if check == "unused":
                    report["unused"] = check_unused(adapter, project, changed, tmp)
                elif check == "suppress":
                    report["suppressions"] = check_suppress(adapter, project, changed)
                elif check == "revert":
                    report["revert"], notes = check_revert(adapter, project, resolved_base, changed, tmp)
                    meta["notes"].extend(notes)
                elif check == "mutate":
                    report["mutants"], notes = check_mutate(
                        adapter,
                        project,
                        changed,
                        tmp,
                        mutate_only=args.mutate_only or None,
                        mutate_exclude=args.mutate_exclude or None,
                        max_mutants=args.max_mutants,
                    )
                    meta["notes"].extend(notes)
                elif check == "coverage":
                    report["uncovered"] = check_coverage(adapter, project, changed, tmp)
            except Exception as exc:  # noqa: BLE001
                meta["errors"][check] = f"{type(exc).__name__}: {exc}"
            meta["timings"][check] = round(time.monotonic() - check_started, 1)
    meta["elapsed_seconds"] = round(time.monotonic() - started, 1)

    previous: dict = {}
    if args.out and Path(args.out).exists():
        previous = json.loads(Path(args.out).read_text())
        old_meta = previous.get("meta", {})
        old_resolved = old_meta.get("resolved_path") or (str(Path(old_meta["path"]).resolve()) if old_meta.get("path") else "")
        if old_meta.get("base") != args.base or old_resolved != str(project):
            previous = {}
    sections = {"unused": "unused", "suppress": "suppressions", "revert": "revert", "mutate": "mutants", "coverage": "uncovered"}
    for check, section in sections.items():
        if section in previous and (check not in checks or check in meta["errors"]):
            report[section] = previous[section]
            if check in meta["errors"]:
                meta["notes"].append(f"kept the {section} section from the last run because the {check} check failed")
    _merge_triage(report, previous)

    live_tests = {r["test"] for r in report.get("revert", [])}
    kept = [s for s in previous.get("smells", []) if s["test"] in live_tests]
    if args.command in ("all", "fast") or kept:
        report["smells"] = kept
    if kept:
        meta["notes"].append(f"kept {len(kept)} smells from the last run; delete any whose test you have changed since")
    if previous.get("meta", {}).get("smells_reviewed") or kept:
        meta["smells_reviewed"] = True

    if args.strict:
        open_items = 0
        invalid_accepts = 0
        for section, is_finding in FINDINGS.items():
            for item in report.get(section, []):
                if not is_finding(item):
                    continue
                if not item.get("accepted"):
                    open_items += 1
                elif not is_valid_accept_reason(item["accepted"]):
                    open_items += 1
                    invalid_accepts += 1
        if invalid_accepts:
            meta["notes"].append(f"{invalid_accepts} accepted item(s) rejected for trivial or short rationale (<12 chars)")
        if report.get("revert") and not meta.get("smells_reviewed"):
            open_items += 1
            meta["notes"].append("smell review not attested; run `prove.py triage --out <report> --mark-smells-reviewed` after reviewing")
        meta["open_items"] = open_items
    report["meta"] = meta

    summary = summarize(report)
    if args.out:
        out = Path(args.out)
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps(report, indent=2) + "\n")
        out.with_suffix(".md").write_text(summary)
        print(summary)
        print(f"Report: {out} (summary: {out.with_suffix('.md')})")
    else:
        print(summary, file=sys.stderr)
        print(json.dumps(report, indent=2))
    if meta["errors"]:
        sys.exit(1)
    if meta.get("open_items"):
        sys.exit(2)


if __name__ == "__main__":
    main()
