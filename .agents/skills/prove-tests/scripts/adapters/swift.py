"""Swift adapter for SwiftPM packages: Periphery plus a manifest check (unused), `swift test`
with Swift Testing's event stream and XCTest fallback (tests), llvm-cov (coverage), and
mutate_fallback (mutation).

Every build shares the package's own .build directory. See references/swift.md.
"""
from __future__ import annotations

import json
import re
import shutil
import signal
from pathlib import Path

from mutate_fallback import mutate as fallback_mutate

from .common import run

# `path:line:col: error:` from swiftc.
COMPILE_ERROR = re.compile(r"^(/[^:\n]+\.swift):\d+:\d+: error:", re.M)
TOP_LEVEL_DECL = re.compile(r"^(?:@\w+\s+)*(?:(?:public|internal|private|fileprivate|open|package|final)\s+)*"
                            r"(?:func|struct|class|enum|protocol|actor|typealias|let|var)\s+(\w+)", re.M)
PRODUCT_DEP = re.compile(r"""\.product\(\s*name:\s*"([^"]+)"(?:\s*,\s*package:\s*"([^"]+)")?""")
XCTEST_CASE = re.compile(r"Test Case '-\[\S+\.(\w+)\s+(test\w+)\]' (passed|failed|skipped)")
# Periphery hints that mean "nothing uses this". redundantPublicAccessibility only says the
# declaration could be internal, so it is left out.
UNUSED_HINTS = {"unused", "assignOnlyProperty", "unusedImport"}


def is_source_file(rel: str) -> bool:
    return rel.endswith(".swift") and Path(rel).name != "Package.swift" and not rel.startswith(".build/")


def is_test_file(rel: str) -> bool:
    return is_source_file(rel) and (rel.startswith("Tests/") or "/Tests/" in rel)


def swift(project: Path, *args: str, timeout: int = 900):
    result = run(["swift", *args], project, timeout=timeout)
    if "Invalid manifest" in result.stderr + result.stdout:
        raise RuntimeError("swift could not load Package.swift; if the Command Line Tools are selected, set "
                           "DEVELOPER_DIR to an Xcode toolchain (see references/swift.md)")
    return result


def native_build_args(project: Path) -> list[str]:
    """Swift 6.4+ defaults to `swiftbuild`, which moves the index store away from Periphery's expected path."""
    help_out = run(["swift", "build", "--help"], project)
    if "--build-system" in help_out.stdout:
        return ["--build-system", "native"]
    return []


def rel_to(project: Path, path: str) -> str:
    return Path(path).resolve().relative_to(project.resolve()).as_posix()


def _product_module_names(project: Path, product_name: str, package_name: str | None, cache: dict[str, dict[str, set[str]]]) -> set[str]:
    """Resolve a SwiftPM product name to its exported module/target names via checkout dump-package."""
    names = {product_name}
    if not package_name:
        return names
    checkouts = project / ".build" / "checkouts"
    if not checkouts.is_dir():
        return names
    dep_dir = checkouts / package_name
    if not dep_dir.is_dir():
        # Match case-insensitively against checkout directory names.
        for candidate in checkouts.iterdir():
            if candidate.is_dir() and candidate.name.lower() == package_name.lower():
                dep_dir = candidate
                break
        else:
            return names
    key = str(dep_dir.resolve())
    if key not in cache:
        mapping: dict[str, set[str]] = {}
        dumped = run(["swift", "package", "dump-package"], dep_dir)
        if dumped.returncode == 0 and dumped.stdout.strip().startswith("{"):
            try:
                pkg = json.loads(dumped.stdout)
                for prod in pkg.get("products", []):
                    pname = prod.get("name")
                    targets = prod.get("targets") or []
                    if pname and targets:
                        mapping[pname] = set(targets)
            except json.JSONDecodeError:
                pass
        cache[key] = mapping
    names |= cache[key].get(product_name, set())
    return names


def unused(project: Path, changed: dict[str, set[int]], tmp: Path) -> list[dict]:
    base_cmd = ["periphery", "scan", "--format", "json", "--quiet", "--project-root", str(project)]
    extra = native_build_args(project)
    cmd = [*base_cmd, "--", *extra] if extra else base_cmd
    scan = run(cmd, project)
    if not scan.stdout.strip().startswith("[") and extra:
        scan = run(base_cmd, project)
    if not scan.stdout.strip().startswith("["):
        raise RuntimeError(f"periphery produced no JSON: {(scan.stderr or scan.stdout).strip()[-500:]}")
    items = []
    for result in json.loads(scan.stdout):
        if not UNUSED_HINTS & set(result.get("hints", [])):
            continue
        path, line = result["location"].rsplit(":", 2)[:2]
        try:
            rel = rel_to(project, path)
        except ValueError:
            continue  # a dependency outside the package
        items.append({"file": rel, "symbol": result["name"], "tool": f"periphery:{result['hints'][0]}", "line": int(line)})

    # Swift has no file imports, so a whole unused file shows up as every top-level
    # declaration in it being unused. Report that as the file.
    for rel in sorted({i["file"] for i in items}):
        text = (project / rel).read_text()
        decl_lines = {text[: m.start()].count("\n") + 1 for m in TOP_LEVEL_DECL.finditer(text)}
        unused_lines = {i["line"] for i in items if i["file"] == rel}
        if decl_lines and decl_lines <= unused_lines:
            items = [i for i in items if i["file"] != rel]
            items.append({"file": rel, "symbol": "(file)", "tool": "periphery", "line": None})

    # Periphery doesn't check the manifest: a product dependency no source file imports.
    manifest = project / "Package.swift"
    if manifest.exists():
        imports = set()
        for source in project.glob("[ST]*/**/*.swift"):
            imports.update(re.findall(r"^\s*(?:@\w+(?:\([^)]*\))?\s+)*import\s+(?:\w+\s+)?(\w+)", source.read_text(), re.M))
        dep_cache: dict[str, dict[str, set[str]]] = {}
        for n, text in enumerate(manifest.read_text().splitlines(), 1):
            for name, pkg_name in PRODUCT_DEP.findall(text):
                expected = _product_module_names(project, name, pkg_name or None, dep_cache)
                if not (expected & imports):
                    items.append({"file": "Package.swift", "symbol": name, "tool": "manifest", "line": n})
    return items


def build_tests(project: Path, tmp: Path) -> list[str]:
    """Build the package and its tests. Test files that don't compile are moved aside into tmp
    and returned; the caller restores them. Errors in production code raise."""
    aside: list[str] = []
    build_args = native_build_args(project)
    prev_handlers: dict[int, object] = {}

    def _handle_signal(signum, frame):
        restore(project, tmp, aside)
        raise KeyboardInterrupt(f"interrupted by signal {signum}")

    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            prev_handlers[sig] = signal.getsignal(sig)
            signal.signal(sig, _handle_signal)
        except (ValueError, OSError):
            pass
    try:
        while True:
            try:
                result = swift(project, "build", *build_args, "--build-tests")
            except BaseException:  # a timeout must not leave test files in tmp, which gets deleted
                restore(project, tmp, aside)
                raise
            if result.returncode == 0:
                return aside
            broken = set()
            for path in COMPILE_ERROR.findall(result.stdout + result.stderr):
                try:
                    broken.add(rel_to(project, path))
                except ValueError:
                    pass
            if not broken or not all(is_test_file(rel) for rel in broken):
                restore(project, tmp, aside)
                log = (result.stderr + result.stdout).strip()
                raise RuntimeError(f"swift build failed: {log[-800:]}")
            for rel in sorted(broken):
                (tmp / "aside" / rel).parent.mkdir(parents=True, exist_ok=True)
                shutil.move(str(project / rel), str(tmp / "aside" / rel))
                aside.append(rel)
            if not any(project.glob("Tests/**/*.swift")):
                return aside  # every test file is broken; nothing left to build
    finally:
        for sig, prev in prev_handlers.items():
            try:
                signal.signal(sig, prev)
            except (ValueError, OSError):
                pass


def restore(project: Path, tmp: Path, aside: list[str]) -> None:
    for rel in list(aside):
        moved = tmp / "aside" / rel
        if moved.exists():
            shutil.move(str(moved), str(project / rel))


def _locate_xctest(project: Path, suite: str, name: str) -> tuple[str, int]:
    suite_pat = re.compile(rf"\bclass\s+{re.escape(suite)}\b")
    fn_pat = re.compile(rf"^\s*func\s+{re.escape(name)}\s*\(")
    for swift_file in sorted(project.glob("Tests/**/*.swift")):
        text = swift_file.read_text(errors="replace")
        if not suite_pat.search(text):
            continue
        for idx, line in enumerate(text.splitlines(), 1):
            if fn_pat.match(line):
                return rel_to(project, str(swift_file)), idx
    return "", 0


def parse_xctest_output(project: Path, output: str, files: list[str] | None) -> list[dict]:
    found = []
    for suite, name, outcome in XCTEST_CASE.findall(output):
        rel, line = _locate_xctest(project, suite, name)
        if not rel or (files is not None and rel not in files):
            continue
        found.append({
            "id": " > ".join([rel, suite, name]),
            "file": rel,
            "line": line,
            "status": outcome,
        })
    return found


def run_tests(project: Path, files: list[str] | None, tmp: Path) -> dict:
    """Run `swift test` and read Swift Testing's event stream plus XCTest stdout fallback."""
    tmp.mkdir(parents=True, exist_ok=True)
    events_path = tmp / "events.jsonl"
    aside = build_tests(project, tmp)
    test_output = ""
    build_args = native_build_args(project)
    try:
        if any(project.glob("Tests/**/*.swift")):
            res = swift(project, "test", *build_args, "--skip-build", "--event-stream-output-path", str(events_path),
                        "--event-stream-version", "0")
            test_output = res.stdout + "\n" + res.stderr
    finally:
        restore(project, tmp, aside)

    tests: dict[str, dict] = {}
    failed, skipped, ended = set(), set(), set()
    for line in events_path.read_text().splitlines() if events_path.exists() else []:
        record = json.loads(line)
        payload = record["payload"]
        if record["kind"] == "test" and payload["kind"] == "function":
            # id is "Module.Suite/Nested/name()/File.swift:line:col"; the suites come first.
            parts = payload["id"].split("/")[:-2]
            suites = [parts[0].split(".", 1)[-1], *parts[1:]] if parts else []
            rel = rel_to(project, payload["sourceLocation"]["_filePath"])
            name = payload["name"].split("(")[0]
            tests[payload["id"]] = {"id": " > ".join([rel, *suites, name]), "file": rel,
                                    "line": payload["sourceLocation"]["line"]}
        elif record["kind"] == "event":
            kind, test_id = payload["kind"], payload.get("testID")
            if kind == "issueRecorded" and not payload.get("issue", {}).get("isKnown"):
                failed.add(test_id)
            elif kind == "testSkipped":
                skipped.add(test_id)
            elif kind == "testEnded":
                ended.add(test_id)
    results = []
    seen_ids = set()
    for key, test in tests.items():
        if files is not None and test["file"] not in files:
            continue
        status = "failed" if key in failed else "skipped" if key in skipped or key not in ended else "passed"
        results.append({**test, "status": status})
        seen_ids.add(test["id"])

    for xct in parse_xctest_output(project, test_output, files):
        if xct["id"] not in seen_ids:
            results.append(xct)
            seen_ids.add(xct["id"])

    return {"tests": results, "compile_errors": sorted(aside)}


def prepare_worktree(repo: Path, worktree: Path, rel_project: str) -> None:
    """Seed the revert worktree with cached SwiftPM git repositories when present."""
    src_repos = repo / rel_project / ".build" / "repositories"
    dst_repos = worktree / rel_project / ".build" / "repositories"
    if src_repos.is_dir() and not dst_repos.exists():
        dst_repos.parent.mkdir(parents=True, exist_ok=True)
        shutil.copytree(src_repos, dst_repos, symlinks=True)


def mutate(project: Path, targets: dict[str, list[tuple[int, int]]], tmp: Path, max_mutants: int | None = None) -> list[dict]:
    hits = coverage(project, sorted(targets), tmp / "coverage")
    build_args = native_build_args(project)
    return fallback_mutate(
        project,
        targets,
        lang="swift",
        hits=hits,
        build=["swift", "build", *build_args, "--build-tests"],
        test=["swift", "test", *build_args, "--skip-build"],
        max_mutants=max_mutants,
    )


def _coverage_binaries(build_dir: Path) -> list[Path]:
    """Return every executable test bundle / runner binary under the SwiftPM build directory."""
    candidates = sorted(build_dir.glob("*.xctest")) + sorted(build_dir.glob("*-test-runner"))
    resolved: list[Path] = []
    seen: set[Path] = set()
    for binary in candidates:
        exe = binary / "Contents" / "MacOS" / binary.stem if (binary / "Contents" / "MacOS").is_dir() else binary
        if exe.is_file():
            key = exe.resolve()
            if key not in seen:
                seen.add(key)
                resolved.append(exe)
    return resolved


def parse_lcov(text: str, project: Path) -> dict[str, dict[int, int]]:
    """Parse LCOV text and merge line hits across multiple binaries using max(count)."""
    hits: dict[str, dict[int, int]] = {}
    current: dict[int, int] | None = None
    for line in text.splitlines():
        if line.startswith("SF:"):
            try:
                rel = rel_to(project, line[3:])
            except ValueError:
                current = None
                continue
            current = hits.setdefault(rel, {})
        elif line.startswith("DA:") and current is not None:
            number, count = line[3:].split(",")[:2]
            num = int(number)
            val = int(count)
            current[num] = max(current.get(num, 0), val)
    return hits


def coverage(project: Path, files: list[str], tmp: Path) -> dict[str, dict[int, int]]:
    """Run `swift test --enable-code-coverage`, export lcov across all test binaries, return hits per line."""
    tmp.mkdir(parents=True, exist_ok=True)
    build_args = native_build_args(project)
    swift(project, "test", *build_args, "--enable-code-coverage")
    codecov = Path(swift(project, "test", *build_args, "--show-codecov-path").stdout.strip())
    profdata = codecov.parent / "default.profdata"
    binaries = _coverage_binaries(codecov.parent.parent)
    if not profdata.exists() or not binaries:
        raise RuntimeError(f"no coverage data under {codecov.parent.parent}")
    obj_args = [str(binaries[0])]
    for extra in binaries[1:]:
        obj_args.extend(["-object", str(extra)])
    lcov = run(["xcrun", "llvm-cov", "export", "-format=lcov", f"-instr-profile={profdata}", *obj_args,
                *[str(project / f) for f in files]], project)
    if lcov.returncode != 0:
        raise RuntimeError(f"llvm-cov export failed: {lcov.stderr.strip()[-500:]}")
    return parse_lcov(lcov.stdout, project)
