"""Rust adapter: clippy + cargo-machete (unused), cargo test, cargo-mutants + boundary pass, cargo-llvm-cov.

Tests can live in tests/ (integration tests) or in #[cfg(test)] modules inside production
files; inline_tests() is the hook the core uses for the second kind. See references/rust.md.
"""
from __future__ import annotations

import json
import os
import re
from pathlib import Path

from mutate_fallback import mask_clike_file, mutate as fallback_mutate

from .common import run

# rustc lints that mean "declared but never used". Not unused_must_use: that is an ignored result.
UNUSED_LINTS = {"dead_code", "unused_imports", "unused_variables", "unused_assignments", "unused_mut",
                "unused_macros", "unused_labels"}
MOD_DECL = re.compile(r'^\s*(?:#\[path\s*=\s*"([^"]+)"\]\s*)?(?:pub(?:\([^)]*\))?\s+)?mod\s+(\w+)\s*;', re.M)
TEST_LINE = re.compile(r"^test (\S+?)(?: - should panic)? \.\.\. (ok|FAILED|ignored)", re.M)
CFG_TEST = re.compile(r"^\s*#\[cfg\((?:test|all\([^)]*\btest\b[^)]*\))\)\]\s*$")
INLINE_MOD = re.compile(r"^\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+\w+\s*\{")
TEST_FN = re.compile(r"^\s*(?:pub\S*\s+)?(?:async\s+)?fn\s+(\w+)\s*\(")
TEST_ATTR = re.compile(r"#\[(?:[\w:]*::)?(?:test|rstest|test_case)\b")
BOUNDARY_OP = re.compile(r" (?:>=|<=) ")


def is_source_file(rel: str) -> bool:
    return rel.endswith(".rs") and not rel.startswith("target/")


def is_test_file(rel: str) -> bool:
    return is_source_file(rel) and (rel.startswith("tests/") or Path(rel).name == "tests.rs")


def _brace_block_end(masked_lines: list[str], start_idx: int, limit_idx: int | None = None) -> int | None:
    """Return 0-based line index where braces opened on/after `start_idx` balance back to zero."""
    end_limit = len(masked_lines) if limit_idx is None else min(len(masked_lines), limit_idx + 1)
    depth = 0
    opened = False
    for idx in range(start_idx, end_limit):
        line = masked_lines[idx]
        for ch in line:
            if ch == "{":
                depth += 1
                opened = True
            elif ch == "}":
                depth -= 1
                if opened and depth == 0:
                    return idx
    return None


def inline_tests(text: str) -> list[tuple[int, int]]:
    """Line spans (1-based, inclusive) of `#[cfg(test)]` (with stacked attrs) `mod name { ... }` blocks."""
    lines = text.splitlines()
    masked = mask_clike_file(text)
    spans: list[tuple[int, int]] = []
    i = 0
    while i < len(lines) - 1:
        if CFG_TEST.match(lines[i]):
            j = i + 1
            while j < len(lines) and (not lines[j].strip() or re.match(r"^\s*(?:#\[|//)", lines[j])):
                j += 1
            if j < len(lines) and INLINE_MOD.match(lines[j]):
                end = _brace_block_end(masked, j)
                if end is not None:
                    spans.append((i + 1, end + 1))
                    i = end
        i += 1
    return spans


def inline_test_fn_spans(text: str) -> list[tuple[int, int, str]]:
    """Return (start_line, end_line, fn_name) for test functions inside #[cfg(test)] blocks."""
    lines = text.splitlines()
    masked = mask_clike_file(text)
    found: list[tuple[int, int, str]] = []
    for mod_start, mod_end in inline_tests(text):
        i = mod_start
        while i <= mod_end:
            match = TEST_FN.match(lines[i - 1])
            if match:
                name = match.group(1)
                start = i
                while start > mod_start and re.match(r"^\s*(?:#\[|///)", lines[start - 2]):
                    start -= 1
                has_test_attr = any(TEST_ATTR.search(lines[k - 1]) for k in range(start, i))
                end_idx = _brace_block_end(masked, i - 1, mod_end - 1)
                if has_test_attr and end_idx is not None:
                    found.append((start, end_idx + 1, name))
                    i = end_idx + 1
            i += 1
    return found


def metadata(project: Path) -> dict:
    result = run(["cargo", "metadata", "--no-deps", "--format-version", "1"], project)
    if result.returncode != 0:
        raise RuntimeError(f"cargo metadata failed: {result.stderr.strip()[-500:]}")
    return json.loads(result.stdout)


def project_targets(project: Path, meta: dict) -> list[dict]:
    """Build targets of the packages whose manifest is inside the project directory."""
    root = project.resolve()
    return [target for package in meta["packages"]
            if Path(package["manifest_path"]).resolve().parent.is_relative_to(root)
            for target in package["targets"]]


def module_files(root: Path) -> set[Path]:
    """Every file in a crate's module tree, following `mod name;` declarations from its root."""
    seen: set[Path] = set()
    stack = [(root.resolve(), True)]
    while stack:
        path, is_root = stack.pop()
        if path in seen or not path.is_file():
            continue
        seen.add(path)
        # lib.rs, main.rs and mod.rs keep submodules beside them; foo.rs keeps them in foo/.
        base = path.parent if is_root or path.name == "mod.rs" else path.with_suffix("")
        for explicit, name in MOD_DECL.findall(path.read_text(errors="replace")):
            if explicit:
                stack.append(((path.parent / explicit).resolve(), False))
            else:
                stack += [((base / f"{name}.rs").resolve(), False), ((base / name / "mod.rs").resolve(), False)]
    return seen


def rel_to(project: Path, path: Path) -> str:
    return path.resolve().relative_to(project.resolve()).as_posix()


def unused(project: Path, changed: dict[str, set[int]], tmp: Path) -> list[dict]:
    items = []
    meta = metadata(project)
    workspace = Path(meta["workspace_root"])
    clippy = run(["cargo", "clippy", "--all-targets", "--message-format=json", "--quiet"], project)
    for line in clippy.stdout.splitlines():
        if not line.startswith("{"):
            continue
        message = json.loads(line)
        diagnostic = message.get("message") or {}
        code = (diagnostic.get("code") or {}).get("code")
        if message.get("reason") != "compiler-message" or code not in UNUSED_LINTS:
            continue
        names = re.findall(r"`([^`]+)`", diagnostic["message"]) or ["(unnamed)"]
        spans = [s for s in diagnostic["spans"] if s["is_primary"]]
        for i, span in enumerate(spans):
            path = (workspace / span["file_name"]).resolve()
            if not path.is_relative_to(project.resolve()):
                continue
            items.append({"file": rel_to(project, path), "symbol": names[i] if len(names) == len(spans) else names[0],
                          "tool": f"clippy:{code}", "line": span["line_start"]})
    if clippy.returncode != 0 and not items and '"reason":"build-finished","success":true' not in clippy.stdout:
        raise RuntimeError(f"cargo clippy failed: {clippy.stderr.strip()[-500:]}")

    # Dependencies declared in a manifest that no source file names.
    machete = run(["cargo", "machete"], project)
    if machete.returncode not in (0, 1):
        raise RuntimeError(f"cargo machete failed (is it installed?): {machete.stderr.strip()[-500:]}")
    manifest = None
    for line in machete.stdout.splitlines():
        header = re.match(r"^\S+ -- (.+Cargo\.toml):$", line)
        if header:
            manifest = (project / header.group(1)).resolve()
        elif line.startswith("\t") and manifest is not None:
            name = line.strip()
            text = manifest.read_text().splitlines()
            declared = re.compile(rf"^\s*({re.escape(name)}\s*=|\[.*dependencies\.{re.escape(name)}\])")
            number = next((n for n, text_line in enumerate(text, 1) if declared.match(text_line)), None)
            items.append({"file": rel_to(project, manifest), "symbol": name, "tool": "cargo-machete", "line": number})

    # .rs files that no target's module tree reaches are never compiled.
    reached: set[Path] = set()
    for target in project_targets(project, meta):
        reached |= module_files(Path(target["src_path"]))
    for rel in changed:
        if is_source_file(rel) and (project / rel).is_file() and (project / rel).resolve() not in reached:
            items.append({"file": rel, "symbol": "(file)", "tool": "module-tree", "line": None})
    return items


def test_location(root: Path, test_path: str) -> tuple[Path, list[str], str]:
    """Map a libtest path such as `cart::tests::adds_tax` to (file, inline suites, test name)."""
    *modules, name = test_path.split("::")
    current, is_root, suites = root.resolve(), True, []
    for module in modules:
        if not suites and re.search(rf"^\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+{module}\s*;", current.read_text(errors="replace"), re.M):
            base = current.parent if is_root or current.name == "mod.rs" else current.with_suffix("")
            child = next((c for c in (base / f"{module}.rs", base / module / "mod.rs") if c.is_file()), None)
            if child is not None:
                current, is_root = child, False
                continue
        suites.append(module)
    return current, suites, name


def first_line(path: Path, suites: list[str], name: str) -> int:
    """The test's first line: its first attribute or doc comment above `fn name`."""
    lines = path.read_text(errors="replace").splitlines()
    start = 0
    if suites:
        start = next((n for n, line in enumerate(lines) if re.match(rf"\s*(pub\S*\s+)?mod\s+{suites[-1]}\b", line)), 0)
    fn = next((n for n in range(start, len(lines)) if re.match(rf"\s*(pub\S*\s+)?(async\s+)?fn\s+{name}\b", lines[n])), None)
    if fn is None:
        return 0
    while fn > 0 and re.match(r"\s*(#\[|///)", lines[fn - 1]):
        fn -= 1
    return fn + 1


def _strip_broken_inline_tests(project: Path, selector: list[str], wanted: set[str], workspace: Path) -> tuple[dict[Path, str], bool]:
    """In a revert worktree, comment out only inline #[test] functions that fail to compile."""
    probe = run(["cargo", "test", "--no-run", "--message-format=json", *selector], project)
    error_lines: dict[str, set[int]] = {}
    for line in probe.stdout.splitlines():
        if not line.startswith("{"):
            continue
        msg = json.loads(line)
        diag = msg.get("message") or {}
        if msg.get("reason") != "compiler-message" or diag.get("level") != "error":
            continue
        for span in diag.get("spans", []):
            if not span.get("is_primary"):
                continue
            path = (workspace / span["file_name"]).resolve()
            if path.is_relative_to(project.resolve()):
                rel = rel_to(project, path)
                if rel in wanted:
                    error_lines.setdefault(rel, set()).add(int(span["line_start"]))

    backups: dict[Path, str] = {}
    removed_any = False
    for rel, lines_with_err in error_lines.items():
        path = project / rel
        original = path.read_text(errors="replace")
        fn_spans = inline_test_fn_spans(original)
        drop_lines: set[int] = set()
        for start, end, _ in fn_spans:
            if any(start <= err <= end for err in lines_with_err):
                drop_lines.update(range(start, end + 1))
        if drop_lines:
            backups[path] = original
            new_lines = [
                f"// prove-tests: stripped compile_only {ln}" if idx in drop_lines else ln
                for idx, ln in enumerate(original.splitlines(), 1)
            ]
            path.write_text("\n".join(new_lines) + "\n")
            removed_any = True
    return backups, removed_any


def run_tests(project: Path, files: list[str] | None, tmp: Path, isolate_compile_errors: bool = False) -> dict:
    """Run `cargo test` once per target that holds the files, so one target failing to build
    doesn't hide the others' results."""
    tests = []
    compile_errors = set()
    meta = metadata(project)
    workspace = Path(meta["workspace_root"])
    for target in project_targets(project, meta):
        kinds = target["kind"]
        if "lib" in kinds or "rlib" in kinds or "proc-macro" in kinds:
            selector = ["--lib"]
        elif "test" in kinds or "bin" in kinds:
            selector = [f"--{kinds[0]}", target["name"]]
        else:
            continue
        root = Path(target["src_path"])
        members = {rel_to(project, p) for p in module_files(root) if p.is_relative_to(project.resolve())}
        wanted = members if files is None else members & set(files)
        if not wanted:
            continue
        result = run(["cargo", "test", "--no-fail-fast", *selector, "--", "--color", "never"], project)
        backups: dict[Path, str] = {}
        try:
            if result.returncode != 0 and not re.search(r"^running \d+ tests?", result.stdout, re.M):
                if isolate_compile_errors and selector == ["--lib"]:
                    backups, stripped = _strip_broken_inline_tests(project, selector, wanted, workspace)
                    if stripped:
                        result = run(["cargo", "test", "--no-fail-fast", *selector, "--", "--color", "never"], project)
                if result.returncode != 0 and not re.search(r"^running \d+ tests?", result.stdout, re.M):
                    compile_errors |= wanted
                    continue
            for test_path, outcome in TEST_LINE.findall(result.stdout):
                path, suites, name = test_location(root, test_path)
                rel = rel_to(project, path)
                if rel not in wanted:
                    continue
                tests.append({
                    "id": " > ".join([rel, *suites, name]),
                    "file": rel,
                    "line": first_line(path, suites, name),
                    "status": {"ok": "passed", "ignored": "skipped"}.get(outcome, "failed"),
                })
        finally:
            for path, original in backups.items():
                path.write_text(original)
    return {"tests": tests, "compile_errors": sorted(compile_errors)}


def _workspace_prefix(project: Path, meta: dict) -> str:
    """POSIX prefix of `project` relative to the Cargo workspace root, or '' when at the root."""
    workspace = Path(meta["workspace_root"]).resolve()
    try:
        rel = project.resolve().relative_to(workspace)
    except ValueError:
        return ""
    return "" if rel == Path(".") else rel.as_posix()


def _package_args(project: Path, meta: dict) -> list[str]:
    """Return `-p <pkg>` flags when `project` is a workspace member rather than the workspace root."""
    if not _workspace_prefix(project, meta):
        return []
    root = project.resolve()
    pkgs = [
        pkg["name"]
        for pkg in meta.get("packages", [])
        if Path(pkg["manifest_path"]).resolve().parent.is_relative_to(root)
    ]
    args: list[str] = []
    for name in pkgs:
        args.extend(["-p", name])
    return args


def prepare_worktree(repo: Path, worktree: Path, rel_project: str) -> None:
    """Share target directories (both project-level and workspace-root) to avoid cold rebuilds."""
    parts = Path(rel_project).parts if rel_project and rel_project != "." else ()
    for depth in range(len(parts) + 1):
        source = repo.joinpath(*parts[:depth], "target")
        target = worktree.joinpath(*parts[:depth], "target")
        if source.is_dir() and not target.exists():
            target.symlink_to(source.resolve(), target_is_directory=True)


def _boundary_targets(project: Path, targets: dict[str, list[tuple[int, int]]], existing: list[dict]) -> dict[str, list[tuple[int, int]]]:
    """Find changed non-test lines containing `>=` or `<=` that cargo-mutants never weakens."""
    already = {(m["file"], m["line"]) for m in existing if ">=" in m["mutation"] or "<=" in m["mutation"]}
    extra: dict[str, list[tuple[int, int]]] = {}
    for rel, ranges in sorted(targets.items()):
        path = project / rel
        if not path.is_file():
            continue
        text = path.read_text(errors="replace")
        test_spans = inline_tests(text)
        lines = text.splitlines()
        hit_lines: list[int] = []
        for start, end in ranges:
            for n in range(start, end + 1):
                if n > len(lines) or (rel, n) in already:
                    continue
                if any(a <= n <= b for a, b in test_spans):
                    continue
                if BOUNDARY_OP.search(lines[n - 1]):
                    hit_lines.append(n)
        if hit_lines:
            extra[rel] = [(n, n) for n in hit_lines]
    return extra


def _workspace_diff_path(rel: str, prefix: str) -> str:
    return f"{prefix}/{rel}" if prefix else rel


def _strip_workspace_prefix(rel: str, prefix: str) -> str | None:
    norm = Path(rel).as_posix()
    if not prefix:
        return norm
    head = f"{prefix}/"
    if norm.startswith(head):
        return norm[len(head):]
    return None


def mutate(project: Path, targets: dict[str, list[tuple[int, int]]], tmp: Path, max_mutants: int | None = None) -> list[dict]:
    """cargo-mutants on the changed lines, plus a boundary pass for `>= -> >` and `<= -> <`."""
    tmp.mkdir(parents=True, exist_ok=True)
    meta = metadata(project)
    prefix = _workspace_prefix(project, meta)
    pkg_args = _package_args(project, meta)
    diff = []
    for rel, ranges in sorted(targets.items()):
        lines = (project / rel).read_text(errors="replace").splitlines()
        ws_rel = _workspace_diff_path(rel, prefix)
        diff.append(f"--- a/{ws_rel}\n+++ b/{ws_rel}\n")
        for start, end in ranges:
            diff.append(f"@@ -{start - 1},0 +{start},{end - start + 1} @@\n")
            diff.extend(f"+{line}\n" for line in lines[start - 1:end])
    diff_path = tmp / "changed.diff"
    diff_path.write_text("".join(diff))
    jobs = str(min(4, os.cpu_count() or 1))
    result = run(["cargo", "mutants", "--in-diff", str(diff_path), "--output", str(tmp), "--no-shuffle",
                  "--jobs", jobs, "--colors", "never"], project)
    outcomes_path = tmp / "mutants.out" / "outcomes.json"
    mutants: list[dict] = []
    if outcomes_path.exists():
        statuses = {"CaughtMutant": "killed", "MissedMutant": "survived", "Timeout": "timeout"}
        for outcome in json.loads(outcomes_path.read_text())["outcomes"]:
            scenario = outcome["scenario"]
            if not isinstance(scenario, dict) or outcome["summary"] not in statuses:
                continue  # the baseline, or Unviable (doesn't build): not a verdict on the tests
            mutant = scenario["Mutant"]
            rel_file = _strip_workspace_prefix(mutant["file"], prefix)
            if rel_file is None:
                continue
            mutants.append({
                "file": rel_file,
                "line": mutant["span"]["start"]["line"],
                "mutation": mutant["name"].split(": ", 1)[-1],
                "status": statuses[outcome["summary"]],
            })
    elif "No mutants" not in result.stdout + result.stderr and result.returncode != 0:
        raise RuntimeError(f"cargo mutants wrote no outcomes (exit {result.returncode}): "
                           f"{(result.stdout + result.stderr).strip()[-500:]}")

    # Supplement cargo-mutants with non-strict boundary weakening (>= -> >, <= -> <).
    # Skip doc-tests for speed so boundary mutation stays fast on crates with heavy docs.
    boundary = _boundary_targets(project, targets, mutants)
    if boundary:
        mutants.extend(
            fallback_mutate(
                project,
                boundary,
                lang="c-like",
                operators_filter={"boundary"},
                build=["cargo", "test", *pkg_args, "--lib", "--bins", "--tests", "--no-run"],
                test=["cargo", "test", *pkg_args, "--lib", "--bins", "--tests"],
                max_mutants=max_mutants,
            )
        )
    return mutants


def coverage(project: Path, files: list[str], tmp: Path) -> dict[str, dict[int, int]]:
    """Line hits from `cargo llvm-cov`, without the lines of inline test modules."""
    tmp.mkdir(parents=True, exist_ok=True)
    meta = metadata(project)
    pkg_args = _package_args(project, meta)
    lcov = tmp / "lcov.info"
    result = run(["cargo", "llvm-cov", *pkg_args, "--lcov", "--output-path", str(lcov)], project)
    if not lcov.exists():
        raise RuntimeError(f"cargo llvm-cov wrote no lcov (is it installed?): {result.stderr.strip()[-500:]}")
    hits: dict[str, dict[int, int]] = {}
    current: dict[int, int] = {}
    for line in lcov.read_text().splitlines():
        if line.startswith("SF:"):
            path = Path(line[3:])
            if path.is_absolute() and not path.resolve().is_relative_to(project.resolve()):
                current = {}  # a file outside the project, such as a path dependency
                continue
            current = hits.setdefault(rel_to(project, path) if path.is_absolute() else path.as_posix(), {})
        elif line.startswith("DA:"):
            number, count = line[3:].split(",")[:2]
            current[int(number)] = int(count)
    # Test code always runs when its test passes; a #[should_panic] test's lines after the
    # panic never do, and those aren't production lines anyway.
    for rel, file_hits in hits.items():
        if rel in files and (project / rel).is_file():
            for start, end in inline_tests((project / rel).read_text(errors="replace")):
                for number in range(start, end + 1):
                    file_hits.pop(number, None)
    return hits
