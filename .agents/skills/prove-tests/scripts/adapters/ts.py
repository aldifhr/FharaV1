"""TypeScript/JavaScript adapter: knip + tsc (unused), vitest (tests, v8 coverage), Stryker (mutation).

Tools are run from the project's node_modules/.bin (or a parent's, for monorepos), so the
project's own versions are used and no package manager is involved. See references/ts.md.
"""
from __future__ import annotations

import json
import re
import signal
import subprocess
from pathlib import Path

from .common import run

SOURCE_EXT = (".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs")
TEST_FILE = re.compile(r"\.(test|spec)\.[cm]?[jt]sx?$|(^|/)(__tests__|tests?)/")
CONFIG_FILE = re.compile(r"(^|/)[^/]+\.config\.[cm]?[jt]s$")
# tsc diagnostics that mean "declared but never used".
UNUSED_TSC = re.compile(r"^(.+?)\((\d+),\d+\): error (TS6133|TS6196|TS6192|TS6198): (.*)$", re.M)
# knip issue types that are unused code (not missing or unresolved things).
UNUSED_KNIP = ["exports", "types", "enumMembers", "namespaceMembers", "classMembers",
               "dependencies", "devDependencies", "optionalPeerDependencies"]
REL_IMPORT = re.compile(r"""(?:from\s+|import\s*\(|require\s*\()\s*['"](\.\.[^'"]+)['"]""")


def is_source_file(rel: str) -> bool:
    return rel.endswith(SOURCE_EXT) and not rel.endswith(".d.ts") and not CONFIG_FILE.search(rel)


def is_test_file(rel: str) -> bool:
    return is_source_file(rel) and bool(TEST_FILE.search(rel))


def node_bin(project: Path, name: str) -> str:
    for directory in [project, *project.parents]:
        candidate = directory / "node_modules" / ".bin" / name
        if candidate.exists():
            return str(candidate)
    raise RuntimeError(f"{name} is not installed in {project} (see references/ts.md)")


def playwright_test_dir(project: Path) -> str | None:
    for name in ("playwright.config.ts", "playwright.config.js", "playwright.config.mjs", "playwright.config.cjs"):
        cfg = project / name
        if cfg.is_file():
            match = re.search(r"""testDir\s*:\s*['"]([^'"]+)['"]""", cfg.read_text(errors="replace"))
            if match:
                return match.group(1).lstrip("./").rstrip("/")
            return ""
    return None


def has_playwright(project: Path) -> bool:
    if playwright_test_dir(project) is not None:
        return True
    pkg = project / "package.json"
    if pkg.is_file():
        text = pkg.read_text(errors="replace")
        if "@playwright/test" in text:
            return True
    return False


def is_playwright_file(project: Path, rel: str) -> bool:
    if not has_playwright(project):
        return False
    pw_dir = playwright_test_dir(project)
    if pw_dir and (rel == pw_dir or rel.startswith(f"{pw_dir}/")):
        return True
    return bool(re.search(r"(^|/)e2e/|\.spec\.[cm]?[jt]sx?$", rel))


def vitest_playwright_excludes(project: Path, files: list[str] | None = None) -> list[str]:
    if not has_playwright(project):
        return []
    if files and all(is_playwright_file(project, f) for f in files):
        return []
    excludes = ["--exclude", "**/e2e/**", "--exclude", "**/*.spec.{ts,tsx,js,jsx}"]
    pw_dir = playwright_test_dir(project)
    if pw_dir:
        excludes.extend(["--exclude", f"{pw_dir}/**"])
    return excludes


def has_parent_escaping_imports(project: Path, targets: dict[str, list[tuple[int, int]]]) -> bool:
    """Detect relative imports that leave `project`, which break Stryker's .stryker-tmp sandbox."""
    root = project.resolve()
    candidates = [project / rel for rel in targets if (project / rel).is_file()]
    src_dir = project / "src"
    if src_dir.is_dir():
        candidates.extend(p for p in src_dir.rglob("*") if p.is_file() and p.suffix in SOURCE_EXT)
    seen: set[Path] = set()
    for path in candidates:
        resolved = path.resolve()
        if resolved in seen:
            continue
        seen.add(resolved)
        text = resolved.read_text(errors="replace")
        for match in REL_IMPORT.finditer(text):
            dest = (resolved.parent / match.group(1)).resolve()
            try:
                dest.relative_to(root)
            except ValueError:
                return True
    return False


def _strip_jsonc(text: str) -> str:
    """Strip // and /* */ comments and trailing commas from tsconfig JSONC without touching strings."""
    out: list[str] = []
    i, n = 0, len(text)
    in_str = False
    while i < n:
        ch = text[i]
        if in_str:
            out.append(ch)
            if ch == "\\" and i + 1 < n:
                out.append(text[i + 1])
                i += 2
                continue
            if ch == '"':
                in_str = False
            i += 1
        elif ch == '"':
            in_str = True
            out.append(ch)
            i += 1
        elif ch == "/" and i + 1 < n and text[i + 1] == "/":
            i += 2
            while i < n and text[i] != "\n":
                i += 1
        elif ch == "/" and i + 1 < n and text[i + 1] == "*":
            i += 2
            while i + 1 < n and not (text[i] == "*" and text[i + 1] == "/"):
                if text[i] == "\n":
                    out.append("\n")
                i += 1
            i += 2
        else:
            out.append(ch)
            i += 1
    return re.sub(r",(\s*[}\]])", r"\1", "".join(out))


def _tsc_projects(project: Path) -> list[str]:
    """Return tsconfig targets to type-check, expanding solution-style `references` configs."""
    root_cfg = project / "tsconfig.json"
    if not root_cfg.is_file():
        return []
    try:
        data = json.loads(_strip_jsonc(root_cfg.read_text(errors="replace")))
    except (json.JSONDecodeError, OSError):
        return ["."]
    refs = data.get("references")
    files = data.get("files")
    if isinstance(refs, list) and refs and isinstance(files, list) and len(files) == 0:
        targets: list[str] = []
        for ref in refs:
            if isinstance(ref, dict) and isinstance(ref.get("path"), str):
                ref_path = ref["path"]
                candidate = project / ref_path
                if candidate.exists():
                    targets.append(ref_path)
        if targets:
            return targets
    return ["."]


def unused(project: Path, changed: dict[str, set[int]], tmp: Path) -> list[dict]:
    items = []
    knip = run([node_bin(project, "knip"), "--reporter", "json", "--no-exit-code"], project)
    if not knip.stdout.strip().startswith("{"):
        raise RuntimeError(f"knip produced no JSON: {knip.stderr.strip()[-500:]}")
    for issue in json.loads(knip.stdout)["issues"]:
        for entry in issue.get("files", []):
            items.append({"file": entry["name"], "symbol": "(file)", "tool": "knip:files", "line": None})
        for kind in UNUSED_KNIP:
            for entry in issue.get(kind, []):
                items.append({"file": issue["file"], "symbol": entry["name"], "tool": f"knip:{kind}", "line": entry.get("line")})

    # knip only sees exports; tsc finds unused private functions, locals and imports.
    seen_tsc: set[tuple[str, str, str, int]] = set()
    for cfg in _tsc_projects(project):
        tsc = run([node_bin(project, "tsc"), "--noEmit", "--pretty", "false", "--noUnusedLocals", "-p", cfg], project)
        for match in UNUSED_TSC.finditer(tsc.stdout):
            name = re.search(r"'([^']+)'", match.group(4))
            rel = Path(match.group(1)).as_posix()
            symbol = name.group(1) if name else "(import)"
            tool = f"tsc:{match.group(3)}"
            line_no = int(match.group(2))
            key = (rel, symbol, tool, line_no)
            if key not in seen_tsc:
                seen_tsc.add(key)
                items.append({
                    "file": rel,
                    "symbol": symbol,
                    "tool": tool,
                    "line": line_no,
                })
    return items


def run_tests(project: Path, files: list[str] | None, tmp: Path) -> dict:
    """Run vitest; return each test's id, file, start line and status, plus files that don't compile."""
    tmp.mkdir(parents=True, exist_ok=True)
    vitest_files = [f for f in files if not is_playwright_file(project, f)] if files is not None else None
    if files is not None and not vitest_files:
        return {"tests": [], "compile_errors": []}
    report_path = tmp / "vitest.json"
    excludes = vitest_playwright_excludes(project, vitest_files)
    run([node_bin(project, "vitest"), "run", "--reporter=json", f"--outputFile={report_path}",
         "--includeTaskLocation", "--passWithNoTests", *excludes, *(vitest_files or [])], project)
    if not report_path.exists():
        raise RuntimeError(f"vitest wrote no report in {project}")

    tests = []
    compile_errors = set()
    root = project.resolve()
    for suite in json.loads(report_path.read_text())["testResults"]:
        rel = Path(suite["name"]).resolve().relative_to(root).as_posix()
        if suite["status"] == "failed" and not suite["assertionResults"]:
            compile_errors.add(rel)  # the file failed to load, so none of its tests ran
        for result in suite["assertionResults"]:
            status = result["status"]
            tests.append({
                "id": " > ".join([rel, *result["ancestorTitles"], result["title"]]),
                "file": rel,
                "line": (result.get("location") or {}).get("line", 0),
                "status": "passed" if status == "passed" else "skipped" if status in ("skipped", "pending", "todo") else "failed",
            })

    # A type error in a test file is a compile failure, as it would be in a compiled language,
    # even though vitest strips types and might run it anyway.
    for cfg in _tsc_projects(project):
        tsc = run([node_bin(project, "tsc"), "--noEmit", "--pretty", "false", "-p", cfg], project)
        for match in re.finditer(r"^(.+?)\(\d+,\d+\): error TS\d+", tsc.stdout, re.M):
            rel = Path(match.group(1)).as_posix()
            if is_test_file(rel):
                compile_errors.add(rel)
    return {"tests": tests, "compile_errors": sorted(compile_errors)}


def prepare_worktree(repo: Path, worktree: Path, rel_project: str) -> None:
    """Link node_modules from the real checkout into the revert worktree, at every level that has one."""
    parts = Path(rel_project).parts
    for depth in range(len(parts) + 1):
        source = repo.joinpath(*parts[:depth], "node_modules")
        target = worktree.joinpath(*parts[:depth], "node_modules")
        if source.is_dir() and not target.exists():
            target.symlink_to(source, target_is_directory=True)


def _write_stryker_vitest_config(project: Path, tmp: Path, extra_excludes: list[str]) -> Path:
    """Create a tiny wrapper vitest config that merges the project's config, pins root, and appends test.exclude."""
    base_cfg = next(
        (project / n for n in ("vitest.config.ts", "vitest.config.mts", "vitest.config.js",
                               "vite.config.ts", "vite.config.mts", "vite.config.js")
         if (project / n).is_file()),
        None,
    )
    wrapper = tmp / "vitest.prove.config.mts"
    excl_json = json.dumps(sorted(set(extra_excludes)))
    root_json = json.dumps(str(project.resolve()))
    if base_cfg is None:
        wrapper.write_text(
            f"export default {{ root: {root_json}, test: {{ exclude: ['**/node_modules/**', ...{excl_json}] }} }};\n"
        )
    else:
        rel_import = json.dumps(str(base_cfg.resolve()))
        wrapper.write_text(
            f"import base from {rel_import};\n"
            f"const resolved = typeof base === 'function' ? await base({{ mode: 'test', command: 'serve' }}) : base;\n"
            f"const prevTest = resolved?.test ?? {{}};\n"
            f"const prevExclude = prevTest.exclude ?? ['**/node_modules/**', '**/dist/**'];\n"
            f"export default {{ ...resolved, root: resolved?.root ?? {root_json}, "
            f"test: {{ ...prevTest, exclude: [...prevExclude, ...{excl_json}] }} }};\n"
        )
    return wrapper


def _dry_run_failed_names(log: str) -> list[str]:
    """Extract `\t<test.name>` entries printed by Stryker's DryRunExecutor."""
    marker = "One or more tests failed in the initial test run:"
    if marker not in log:
        return []
    names: list[str] = []
    for line in log.split(marker, 1)[1].splitlines():
        if line.startswith("\t") and not line.startswith("\t\t"):
            names.append(line.strip())
        elif line and not line.startswith("\t"):
            break
    return names


def _match_failed_files(failed_names: list[str], probe_tests: list[dict]) -> set[str]:
    matched: set[str] = set()
    for name in failed_names:
        norm = " ".join(name.split())
        for test in probe_tests:
            tid_no_file = test["id"].split(" > ", 1)[-1]
            flat = tid_no_file.replace(" > ", " ")
            if norm == flat or norm == tid_no_file or norm.endswith(flat) or flat.endswith(norm):
                matched.add(test["file"])
    return matched


def mutate(project: Path, targets: dict[str, list[tuple[int, int]]], tmp: Path) -> list[dict]:
    tmp.mkdir(parents=True, exist_ok=True)
    config: dict = {}
    for name in ("stryker.config.json", "stryker.conf.json", ".stryker.conf.json"):
        if (project / name).exists():
            config = json.loads((project / name).read_text())
            break
    config.setdefault("testRunner", "vitest")
    config.setdefault("coverageAnalysis", "perTest")
    # Auto-enable inPlace when relative imports leave `project` so Stryker's sandbox copy doesn't break.
    if "inPlace" not in config and has_parent_escaping_imports(project, targets):
        config["inPlace"] = True
    # Stryker's vitest "related" lookup misses tests when some mutated files have no
    # direct importer; perTest coverage already limits which tests run per mutant.
    if config["testRunner"] == "vitest":
        config.setdefault("vitest", {}).setdefault("related", False)
    report_path = tmp / "mutation.json"
    config.update({
        "mutate": [f"{f}:{start}-{end}" for f, ranges in targets.items() for start, end in ranges],
        "reporters": ["json"],
        "jsonReporter": {"fileName": str(report_path)},
        "cleanTempDir": True,
    })
    # The sandbox stays inside the project (Stryker's default) so node resolution still
    # reaches the project's node_modules when that is a symlink.
    temp_dir = project / config.setdefault("tempDirName", ".stryker-tmp")
    existed = temp_dir.exists()
    # pnpm's strict layout hides the runner plugin from Stryker's default plugin glob,
    # so load it by path.
    runner_name = f"@stryker-mutator/{config['testRunner']}-runner"
    runner = next((d / "node_modules" / runner_name for d in [project, *project.parents]
                   if (d / "node_modules" / runner_name).exists()), None)
    if runner is None:
        raise RuntimeError(f"{runner_name} is not installed (see references/ts.md)")
    pkg_data = json.loads((runner / "package.json").read_text())
    exports = pkg_data.get("exports")
    entry = exports.get(".") if isinstance(exports, dict) else None
    if isinstance(entry, dict):
        entry = entry.get("import") or entry.get("default") or entry.get("require")
    if not entry:
        entry = pkg_data.get("main")
    if not entry:
        raise RuntimeError(f"could not determine entry point for {runner_name}")
    config["appendPlugins"] = [str((runner / entry).resolve())]
    # TypeScript 7 (the native port) has no JS API, which Stryker's tsconfig rewrite needs.
    # The rewrite only fixes extends/references paths that leave the project, so skip it.
    for directory in [project, *project.parents]:
        typescript = directory / "node_modules" / "typescript" / "package.json"
        if typescript.exists():
            if int(json.loads(typescript.read_text())["version"].split(".")[0]) >= 7:
                config["tsconfigFile"] = "prove-tests-no-tsconfig.json"
            break

    pw_excludes: list[str] = []
    if config["testRunner"] == "vitest" and has_playwright(project) and "configFile" not in config.get("vitest", {}):
        pw_dir = playwright_test_dir(project)
        pw_excludes = ["**/e2e/**", "**/*.spec.{ts,tsx,js,jsx}"] + ([f"{pw_dir}/**"] if pw_dir else [])
        config["vitest"]["configFile"] = str(_write_stryker_vitest_config(project, tmp, pw_excludes))

    config_path = tmp / "stryker.config.json"
    config_path.write_text(json.dumps(config, indent=2))

    # Snapshot targets when inPlace is active so a timeout or SIGTERM never strands mutants on disk.
    in_place = bool(config.get("inPlace"))
    snapshots: dict[Path, bytes] = {}
    if in_place:
        for rel in targets:
            target_file = project / rel
            if target_file.is_file():
                snapshots[target_file] = target_file.read_bytes()

    def _restore_in_place() -> None:
        for path, data in snapshots.items():
            if not path.exists() or path.read_bytes() != data:
                path.write_bytes(data)

    prev_handlers: dict[int, object] = {}
    if in_place:
        def _handle_signal(signum, frame):
            _restore_in_place()
            raise KeyboardInterrupt(f"interrupted by signal {signum}")
        for sig in (signal.SIGINT, signal.SIGTERM):
            try:
                prev_handlers[sig] = signal.getsignal(sig)
                signal.signal(sig, _handle_signal)
            except (ValueError, OSError):
                pass

    stryker_timeout = 900
    try:
        try:
            result = run([node_bin(project, "stryker"), "run", str(config_path)], project, timeout=stryker_timeout)
        except subprocess.TimeoutExpired as exc:
            if in_place:
                _restore_in_place()
            raise RuntimeError(f"Stryker timed out after {stryker_timeout}s") from exc

        # If Stryker aborted on pre-existing failing or instrumentation-flaky vitest files,
        # exclude failing files and scope to related tests so unrelated broken suites don't block mutation.
        excluded: set[str] = set(pw_excludes)
        probe: dict | None = None
        for attempt in range(3):
            if report_path.exists() or config["testRunner"] != "vitest":
                break
            raw_log = re.sub(r"\x1b\[[0-9;]*m", "", result.stdout + "\n" + result.stderr)
            if "failed tests in the initial test run" not in raw_log:
                break
            if probe is None:
                probe = run_tests(project, None, tmp / "precheck")
            new_excludes = {t["file"] for t in probe["tests"] if t["status"] == "failed"} | set(probe["compile_errors"])
            new_excludes |= _match_failed_files(_dry_run_failed_names(raw_log), probe["tests"])
            switched_related = False
            if not config["vitest"].get("related"):
                config["vitest"]["related"] = True
                switched_related = True
            if not (new_excludes - excluded) and not switched_related:
                break
            excluded |= new_excludes
            config["vitest"]["configFile"] = str(_write_stryker_vitest_config(project, tmp, sorted(excluded)))
            config_path.write_text(json.dumps(config, indent=2))
            try:
                result = run([node_bin(project, "stryker"), "run", str(config_path)], project, timeout=stryker_timeout)
            except subprocess.TimeoutExpired as exc:
                if in_place:
                    _restore_in_place()
                raise RuntimeError(f"Stryker timed out after {stryker_timeout}s") from exc
    finally:
        if in_place:
            _restore_in_place()
            for sig, prev in prev_handlers.items():
                try:
                    signal.signal(sig, prev)
                except (ValueError, OSError):
                    pass

    if not existed and temp_dir.is_dir() and not any(temp_dir.iterdir()):
        temp_dir.rmdir()
    if not report_path.exists():
        log = re.sub(r"\x1b\[[0-9;]*m", "", result.stdout + result.stderr)
        errors = [line for line in log.splitlines() if "ERROR" in line or "Error:" in line]
        hint = ""
        if "Initial test run" in log or "failed" in log.lower():
            hint = " (hint: fix or exclude pre-existing failing tests before running mutate; see references/ts.md)"
        raise RuntimeError("Stryker wrote no report: " + " | ".join(errors[:3] or [log.strip()[-500:]]) + hint)

    statuses = {"Killed": "killed", "Survived": "survived", "NoCoverage": "survived", "Timeout": "timeout"}
    mutants = []
    for rel, data in json.loads(report_path.read_text())["files"].items():
        for mutant in data["mutants"]:
            if mutant["status"] not in statuses:
                continue  # CompileError, RuntimeError, Ignored: not a verdict on the tests
            replacement = " ".join(str(mutant.get("replacement", "")).split())
            mutants.append({
                "file": Path(rel).as_posix(),
                "line": mutant["location"]["start"]["line"],
                "mutation": f"{mutant['mutatorName']}: {replacement[:80]}",
                "status": statuses[mutant["status"]],
                "covered": mutant["status"] != "NoCoverage",
            })
    return mutants


def coverage(project: Path, files: list[str], tmp: Path) -> dict[str, dict[int, int]]:
    """Run vitest with v8 coverage; return hits per executable line for each file."""
    out_dir = tmp / "lcov"
    excludes = vitest_playwright_excludes(project)
    run([node_bin(project, "vitest"), "run", "--coverage.enabled", "--coverage.provider=v8",
         "--coverage.reporter=lcov", "--coverage.reportOnFailure", f"--coverage.reportsDirectory={out_dir}",
         *excludes, *[f"--coverage.include={f}" for f in files]], project)
    lcov = out_dir / "lcov.info"
    if not lcov.exists():
        raise RuntimeError("vitest wrote no lcov.info; is @vitest/coverage-v8 installed?")
    hits: dict[str, dict[int, int]] = {}
    current: dict[int, int] = {}
    for line in lcov.read_text().splitlines():
        if line.startswith("SF:"):
            path = Path(line[3:])
            rel = path.resolve().relative_to(project.resolve()).as_posix() if path.is_absolute() else path.as_posix()
            current = hits.setdefault(rel, {})
        elif line.startswith("DA:"):
            number, count = line[3:].split(",")[:2]
            current[int(number)] = int(count)
    return hits
