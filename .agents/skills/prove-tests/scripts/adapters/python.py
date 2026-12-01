"""Python adapter: ruff + vulture + import scan (unused), pytest/unittest, mutmut/fallback, coverage.py.

Prefers the project's virtualenv (.venv, venv, or $VIRTUAL_ENV) and pytest/mutmut/coverage when
installed; falls back cleanly to system python3, unittest, and mutate_fallback on bare repos.
See references/python.md.
"""
from __future__ import annotations

import ast
import json
import os
import re
import shutil
import sys
from pathlib import Path

from mutate_fallback import mutate as fallback_mutate

from .common import run

SKIP_DIRS = {".venv", "venv", ".git", "mutants", "node_modules", "build", "dist", "__pycache__",
             ".pytest_cache", ".mypy_cache", ".ruff_cache", ".tox", ".nox"}
TEST_FILE = re.compile(r"(^|/)(test_[^/]*|[^/]*_test)\.py$|(^|/)tests?/|(^|/)conftest\.py$")
VULTURE_LINE = re.compile(r"^(.+?):(\d+): unused (\w+(?: \w+)?) '([^']+)'", re.M)

# pytest with a plugin that records each test's node id, first line and outcome.
PYTEST_RUNNER = r'''
import json, sys
import pytest

out_path, args = sys.argv[1], sys.argv[2:]
tests, errors = [], []

class Recorder:
    def pytest_runtest_logreport(self, report):
        if report.when == "call" or (report.when == "setup" and report.outcome != "passed"):
            tests.append({"nodeid": report.nodeid, "line": report.location[1] + 1, "outcome": report.outcome})

    def pytest_collectreport(self, report):
        if report.failed:
            errors.append(report.nodeid)

code = pytest.main(args, plugins=[Recorder()])
with open(out_path, "w") as f:
    json.dump({"tests": tests, "errors": errors, "exit": int(code)}, f)
'''

# Zero-dependency unittest recorder used when pytest is not installed.
UNITTEST_RUNNER = r'''
import importlib.util, inspect, json, sys, unittest
from pathlib import Path

out_path = Path(sys.argv[1])
root = Path(sys.argv[2]).resolve()
files = sys.argv[3:]
sys.path.insert(0, str(root))
if (root / "src").is_dir():
    sys.path.insert(0, str(root / "src"))

loader = unittest.TestLoader()
suite = unittest.TestSuite()
compile_errors = []

if files:
    targets = [Path(f) for f in files]
else:
    targets = sorted(p.relative_to(root) for p in root.rglob("test_*.py"))

for idx, rel in enumerate(targets):
    full = (root / rel).resolve()
    try:
        spec = importlib.util.spec_from_file_location(f"_prove_ut_{idx}", full)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        suite.addTests(loader.loadTestsFromModule(mod))
    except Exception:
        compile_errors.append(rel.as_posix())

tests = []

class Recorder(unittest.TestResult):
    def _record(self, test, status):
        cls = test.__class__
        method_name = getattr(test, "_testMethodName", "")
        method = getattr(cls, method_name, None)
        try:
            src_file = Path(inspect.getsourcefile(method or cls)).resolve().relative_to(root).as_posix()
            line = inspect.getsourcelines(method or cls)[1]
        except Exception:
            src_file, line = "", 0
        tests.append({"id": f"{src_file} > {cls.__name__} > {method_name}", "file": src_file, "line": line, "status": status})

    def addSuccess(self, test):
        super().addSuccess(test)
        self._record(test, "passed")

    def addFailure(self, test, err):
        super().addFailure(test, err)
        self._record(test, "failed")

    def addError(self, test, err):
        super().addError(test, err)
        self._record(test, "failed")

    def addSkip(self, test, reason):
        super().addSkip(test, reason)
        self._record(test, "skipped")

res = Recorder()
suite.run(res)
out_path.write_text(json.dumps({"tests": tests, "compile_errors": sorted(set(compile_errors))}))
'''

# Reads mutmut 3's results in its work directory and finds each mutant's line in the source.
MUTMUT_RESULTS = r'''
import ast, json, re, sys
from pathlib import Path
from mutmut.mutation.data import SourceFileMutationData
from mutmut.mutation.diff_apply import get_diff_for_mutant
from mutmut.stats import status_by_exit_code
from mutmut.utils.file_utils import walk_mutatable_files
from mutmut.utils.format_utils import orig_function_and_class_names_from_key

def function_span(tree, name, class_name):
    if class_name:
        scopes = [n for n in ast.walk(tree) if isinstance(n, ast.ClassDef) and n.name == class_name]
    else:
        scopes = [tree]
    for scope in scopes:
        for child in scope.body:
            if isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef)) and child.name == name:
                return min([child.lineno] + [d.lineno for d in child.decorator_list]), child.end_lineno
    for node in ast.walk(tree):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name == name:
            return min([node.lineno] + [d.lineno for d in node.decorator_list]), node.end_lineno
    return None

results = []
for path in walk_mutatable_files():
    data = SourceFileMutationData(path=path)
    try:
        data.load()
    except FileNotFoundError:
        continue
    source = Path(path).read_text().splitlines()
    tree = ast.parse("\n".join(source))
    for key, exit_code in data.exit_code_by_key.items():
        status = status_by_exit_code[exit_code]
        name, class_name = orig_function_and_class_names_from_key(key)
        span = function_span(tree, name, class_name)
        diff = get_diff_for_mutant(key, path=path).splitlines()
        removed = next((l[1:] for l in diff if l.startswith("-") and not l.startswith("---")), None)
        added = next((l[1:] for l in diff if l.startswith("+") and not l.startswith("+++")), "")
        offset = 0
        hunk = next((l for l in diff if l.startswith("@@")), None)
        if hunk:
            body = diff[diff.index(hunk) + 1:]
            offset = int(re.match(r"@@ -(\d+)", hunk).group(1)) - 1
            offset += next((i for i, l in enumerate(body) if l.startswith("-")), 0)
        line = None
        if span and removed is not None:
            candidates = [n for n in range(span[0], span[1] + 1) if source[n - 1].strip() == removed.strip()]
            line = min(candidates, key=lambda n: abs(n - (span[0] + offset)), default=None)
        results.append({"file": str(path), "line": line, "status": status, "name": key,
                        "mutation": (removed or "").strip() + " -> " + added.strip()})
print(json.dumps(results))
'''


def is_source_file(rel: str) -> bool:
    return rel.endswith(".py") and not any(part in SKIP_DIRS for part in Path(rel).parts)


def is_test_file(rel: str) -> bool:
    return is_source_file(rel) and bool(TEST_FILE.search(rel))


def venv_bin(project: Path) -> Path | None:
    candidates = [project / ".venv", project / "venv"]
    if os.environ.get("VIRTUAL_ENV"):
        candidates.append(Path(os.environ["VIRTUAL_ENV"]))
    for venv in candidates:
        if (venv / "bin" / "python").exists():
            return venv / "bin"
    return None


def python_exe(project: Path) -> str:
    vbin = venv_bin(project)
    return str(vbin / "python") if vbin is not None else sys.executable


def find_tool(project: Path, name: str) -> str | None:
    vbin = venv_bin(project)
    if vbin is not None and (vbin / name).exists():
        return str(vbin / name)
    return shutil.which(name)


def has_module(project: Path, module: str) -> bool:
    res = run([python_exe(project), "-c", f"import {module}"], project)
    return res.returncode == 0


def python_files(project: Path) -> list[str]:
    files = []
    for root, dirs, names in os.walk(project):
        dirs[:] = [d for d in dirs if d not in SKIP_DIRS and not d.startswith(".")]
        files += [Path(root, n).relative_to(project).as_posix() for n in names if n.endswith(".py")]
    return sorted(files)


def source_root(project: Path) -> Path:
    return project / "src" if (project / "src").is_dir() else project


def module_name(project: Path, rel: str) -> str | None:
    """Dotted module name of a file under the source root, or None outside it."""
    path = (project / rel).resolve()
    root = source_root(project).resolve()
    if not path.is_relative_to(root):
        return None
    parts = list(path.relative_to(root).with_suffix("").parts)
    if parts[-1] == "__init__":
        parts.pop()
    return ".".join(parts) or None


def imported_modules(project: Path, files: list[str]) -> set[str]:
    """Every module name an import statement in the files could refer to, with its parents."""
    names: set[str] = set()
    for rel in files:
        try:
            tree = ast.parse((project / rel).read_text(errors="replace"))
        except SyntaxError:
            continue
        package = (module_name(project, rel) or "").split(".")
        if not rel.endswith("__init__.py"):
            package = package[:-1]
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                found = [alias.name for alias in node.names]
            elif isinstance(node, ast.ImportFrom):
                base = node.module or ""
                if node.level:
                    prefix = package[: len(package) - node.level + 1] if node.level > 1 else package
                    base = ".".join([*prefix, *([base] if base else [])])
                # `from pkg import mod` may import a submodule.
                found = [base] + [f"{base}.{alias.name}" if base else alias.name for alias in node.names]
            else:
                continue
            for name in found:
                parts = name.split(".")
                names.update(".".join(parts[: i + 1]) for i in range(len(parts)))
    return names


def _python_env(project: Path) -> dict[str, str]:
    """Prepend project/src and project to PYTHONPATH so editable .venv .pth files cannot shadow a worktree."""
    root = project.resolve()
    entries = []
    if (root / "src").is_dir():
        entries.append(str(root / "src"))
    entries.append(str(root))
    existing = os.environ.get("PYTHONPATH", "")
    if existing:
        entries.append(existing)
    return {"PYTHONPATH": os.pathsep.join(entries)}


def _parse_project_deps_fallback(text: str) -> list[str]:
    """Parse `[project] dependencies = [...]` on Python 3.9-3.10 without external TOML packages."""
    lines = text.splitlines()
    section = None
    in_list = False
    depth = 0
    raw_items: list[str] = []
    buf: list[str] = []
    in_quote: str | None = None

    for line in lines:
        if not in_list:
            header = re.match(r"^\s*\[([^\]]+)\]\s*(?:#.*)?$", line)
            if header:
                section = header.group(1).strip()
                continue
            if section == "project":
                m = re.match(r"^\s*dependencies\s*=\s*\[(.*)$", line)
                if m:
                    in_list = True
                    depth = 1
                    rest = m.group(1)
                else:
                    continue
            else:
                continue
        else:
            rest = line

        i = 0
        while i < len(rest):
            ch = rest[i]
            if in_quote:
                if in_quote == '"' and ch == "\\" and i + 1 < len(rest):
                    buf.append(rest[i + 1])
                    i += 2
                    continue
                if ch == in_quote:
                    raw_items.append("".join(buf))
                    buf = []
                    in_quote = None
                else:
                    buf.append(ch)
                i += 1
            else:
                if ch == "#":
                    break
                if ch in ('"', "'"):
                    in_quote = ch
                    buf = []
                elif ch == "[":
                    depth += 1
                elif ch == "]":
                    depth -= 1
                    if depth == 0:
                        in_list = False
                        break
                i += 1
        if not in_list:
            break
    return raw_items


def declared_dependencies(pyproject: Path) -> list[tuple[str, int]]:
    """(name, line) of each `[project]` dependency, handling PEP 508 extras, markers, and comments."""
    text = pyproject.read_text(errors="replace")
    lines = text.splitlines()
    raw_deps: list[str] = []
    try:
        import tomllib  # type: ignore[import-not-found]
        data = tomllib.loads(text)
        raw_deps = [d for d in (data.get("project") or {}).get("dependencies", []) if isinstance(d, str)]
    except ImportError:
        raw_deps = _parse_project_deps_fallback(text)
    except Exception:
        raw_deps = _parse_project_deps_fallback(text)

    deps: list[tuple[str, int]] = []
    in_project = False
    search_start = 0
    for idx, ln in enumerate(lines):
        if re.match(r"^\s*\[project\]\s*(?:#.*)?$", ln):
            in_project = True
            search_start = idx
            break
    for req in raw_deps:
        match = re.match(r"^\s*([A-Za-z0-9][A-Za-z0-9._-]*)", req)
        if not match:
            continue
        pkg = match.group(1)
        pat = re.compile(rf"""['"]\s*{re.escape(pkg)}(?:[^A-Za-z0-9._-]|$)""")
        line_no = 1
        start = search_start if in_project else 0
        for idx in range(start, len(lines)):
            stripped = lines[idx].lstrip()
            if stripped.startswith("#"):
                continue
            if pat.search(lines[idx]):
                line_no = idx + 1
                break
        deps.append((pkg, line_no))
    return deps


def unused(project: Path, changed: dict[str, set[int]], tmp: Path) -> list[dict]:
    items = []
    ruff_bin = find_tool(project, "ruff")
    if ruff_bin:
        ruff = run([ruff_bin, "check", "--select", "F401,F841", "--output-format", "json",
                    "--no-fix", "--exit-zero", "."], project)
        if not ruff.stdout.strip().startswith("["):
            raise RuntimeError(f"ruff produced no JSON: {ruff.stderr.strip()[-500:]}")
        for issue in json.loads(ruff.stdout):
            name = re.search(r"`([^`]+)`", issue["message"])
            items.append({"file": Path(issue["filename"]).resolve().relative_to(project.resolve()).as_posix(),
                          "symbol": name.group(1) if name else issue["code"], "tool": f"ruff:{issue['code']}",
                          "line": issue["location"]["row"]})

    # Modules inside a package that no file imports. Test files, conftest, __init__ and
    # __main__ are entry points, as are modules named in [project.scripts].
    files = python_files(project)
    imported = imported_modules(project, files)
    pyproject = project / "pyproject.toml"
    scripts = set(re.findall(r"=\s*[\"']([\w.]+):", pyproject.read_text())) if pyproject.exists() else set()
    unimported = set()
    for rel in changed:
        name = module_name(project, rel) if is_source_file(rel) and (project / rel).is_file() else None
        if (name and "." in name and not is_test_file(rel) and Path(rel).name not in ("__init__.py", "__main__.py")
                and name not in imported and name not in scripts):
            unimported.add(rel)
            items.append({"file": rel, "symbol": "(file)", "tool": "import-scan", "line": None})

    vulture_bin = find_tool(project, "vulture")
    if vulture_bin:
        vulture = run([vulture_bin, ".", "--exclude", ",".join(sorted(SKIP_DIRS))], project)
        if vulture.returncode not in (0, 3):
            raise RuntimeError(f"vulture failed: {(vulture.stderr or vulture.stdout).strip()[-500:]}")
        for path, line, kind, name in VULTURE_LINE.findall(vulture.stdout):
            rel = Path(path).resolve().relative_to(project.resolve()).as_posix() if Path(path).is_absolute() else Path(path).as_posix()
            if rel not in unimported:  # already reported as a whole file
                items.append({"file": rel, "symbol": name, "tool": f"vulture:{kind.replace(' ', '-')}", "line": int(line)})

    # Declared dependencies none of whose import names any file imports.
    if pyproject.exists():
        deps = declared_dependencies(pyproject)
        if deps:
            mapping = run([python_exe(project), "-c",
                           "import json, importlib.metadata as m; print(json.dumps(m.packages_distributions()))"], project)
            modules_by_dist: dict[str, set[str]] = {}
            for module, dists in (json.loads(mapping.stdout) if mapping.returncode == 0 else {}).items():
                for dist in dists:
                    modules_by_dist.setdefault(re.sub(r"[-_.]+", "-", dist).lower(), set()).add(module)
            top_level = {name.split(".")[0] for name in imported}
            for name, line in deps:
                key = re.sub(r"[-_.]+", "-", name).lower()
                modules = modules_by_dist.get(key, {key.replace("-", "_")})
                if not modules & top_level:
                    items.append({"file": "pyproject.toml", "symbol": name, "tool": "import-scan:dependency", "line": line})
    return items


def run_tests(project: Path, files: list[str] | None, tmp: Path) -> dict:
    tmp.mkdir(parents=True, exist_ok=True)
    env = _python_env(project)
    if has_module(project, "pytest"):
        runner = tmp / "prove_pytest_runner.py"
        runner.write_text(PYTEST_RUNNER)
        out = tmp / "pytest.json"
        result = run([python_exe(project), str(runner), str(out), "--rootdir", str(project.resolve()), "-p", "no:cacheprovider",
                      "--continue-on-collection-errors", "-q", *(files or [])], project, env=env)
        if not out.exists():
            raise RuntimeError(f"pytest wrote no results: {(result.stdout + result.stderr).strip()[-500:]}")
        data = json.loads(out.read_text())
        tests = []
        for test in data["tests"]:
            rel, *names = test["nodeid"].split("::")
            tests.append({
                "id": " > ".join([rel, *names]),
                "file": rel,
                "line": test["line"],
                "status": {"passed": "passed", "skipped": "skipped"}.get(test["outcome"], "failed"),
            })
        compile_errors = sorted({nodeid.split("::")[0] for nodeid in data["errors"] if nodeid})
        return {"tests": tests, "compile_errors": compile_errors}

    runner = tmp / "prove_unittest_runner.py"
    runner.write_text(UNITTEST_RUNNER)
    out = tmp / "unittest.json"
    result = run([python_exe(project), str(runner), str(out), str(project.resolve()), *(files or [])], project, env=env)
    if not out.exists():
        raise RuntimeError(f"unittest wrote no results: {(result.stdout + result.stderr).strip()[-500:]}")
    return json.loads(out.read_text())


def prepare_worktree(repo: Path, worktree: Path, rel_project: str) -> None:
    """Link the checkout's virtualenv into the revert worktree."""
    for name in (".venv", "venv"):
        source = repo / rel_project / name
        target = worktree / rel_project / name
        if source.is_dir() and not target.exists():
            target.symlink_to(source.resolve(), target_is_directory=True)


def _fallback_test_cmd(project: Path) -> list[str]:
    py = python_exe(project)
    if has_module(project, "pytest"):
        return [py, "-m", "pytest", "-q", "-p", "no:cacheprovider"]
    test_dir = "tests" if (project / "tests").is_dir() else "."
    return [py, "-m", "unittest", "discover", "-s", test_dir]


def mutate(project: Path, targets: dict[str, list[tuple[int, int]]], tmp: Path, max_mutants: int | None = None) -> list[dict]:
    """mutmut 3 in a scratch copy of the project; falls back to mutate_fallback if mutmut is absent or breaks."""
    mutmut_bin = find_tool(project, "mutmut")
    if mutmut_bin:
        work = tmp / "work"
        shutil.copytree(project, work, symlinks=True, ignore=shutil.ignore_patterns(*SKIP_DIRS))
        files = sorted(f for f in targets if (project / f).is_file())
        only = "only_mutate = [" + ", ".join(json.dumps(f) for f in files) + "]"
        pyproject = work / "pyproject.toml"
        text = pyproject.read_text() if pyproject.exists() else ""
        if re.search(r"^\[tool\.mutmut\]\s*$", text, re.M):
            text = re.sub(r"^\s*only_mutate\s*=.*$\n?", "", text, flags=re.M)
            text = re.sub(r"^\[tool\.mutmut\]\s*$", "[tool.mutmut]\n" + only, text, count=1, flags=re.M)
        else:
            text += f"\n[tool.mutmut]\n{only}\n"
        pyproject.write_text(text)

        jobs = str(min(4, os.cpu_count() or 1))
        result = run([mutmut_bin, "run", "--max-children", jobs], work)
        helper = tmp / "mutmut_results.py"
        helper.write_text(MUTMUT_RESULTS)
        listed = run([python_exe(project), str(helper)], work)
        if listed.returncode == 0 and listed.stdout.strip().startswith("["):
            statuses = {"killed": "killed", "caught by type check": "killed", "survived": "survived",
                        "no tests": "survived", "timeout": "timeout"}
            mutants = []
            for mutant in json.loads(listed.stdout):
                if mutant["status"] not in statuses or mutant["line"] is None:
                    continue  # skipped, suspicious or not checked: not a verdict on the tests
                mutants.append({
                    "file": Path(mutant["file"]).as_posix(),
                    "line": mutant["line"],
                    "mutation": mutant["mutation"][:100],
                    "status": statuses[mutant["status"]],
                    "covered": mutant["status"] != "no tests",
                })
            return mutants
        # If mutmut failed due to version/import mismatch, fall back to mutate_fallback instead of aborting.
        if "ImportError" not in listed.stderr and "ModuleNotFoundError" not in listed.stderr:
            raise RuntimeError(f"mutmut gave no results (run exit {result.returncode}): "
                               f"{(result.stdout + result.stderr + listed.stderr).strip()[-500:]}")

    hits = coverage(project, sorted(targets), tmp / "coverage") if find_tool(project, "coverage") else None
    # Run fallback mutation inside a scratch copy so the live checkout is never mutated on disk.
    work = tmp / "fallback_work"
    shutil.copytree(project, work, symlinks=True, ignore=shutil.ignore_patterns(*SKIP_DIRS))
    for name in (".venv", "venv"):
        src_venv = project / name
        dst_venv = work / name
        if src_venv.is_dir() and not dst_venv.exists():
            dst_venv.symlink_to(src_venv.resolve(), target_is_directory=True)
    return fallback_mutate(
        work,
        targets,
        lang="python",
        test=_fallback_test_cmd(work),
        hits=hits,
        max_mutants=max_mutants,
        env=_python_env(work),
    )


def coverage(project: Path, files: list[str], tmp: Path) -> dict[str, dict[int, int]]:
    """coverage.py line data for the changed files; returns empty map if coverage is not installed."""
    cov_bin = find_tool(project, "coverage")
    if not cov_bin:
        return {}
    tmp.mkdir(parents=True, exist_ok=True)
    data_file = tmp / ".coverage"
    report = tmp / "coverage.json"
    include = ",".join(files)
    env = _python_env(project)
    test_args = ["-m", "pytest", "-q", "-p", "no:cacheprovider"] if has_module(project, "pytest") else ["-m", "unittest", "discover", "-s", "tests" if (project / "tests").is_dir() else "."]
    run([cov_bin, "run", f"--data-file={data_file}", f"--include={include}", *test_args], project, env=env)
    result = run([cov_bin, "json", f"--data-file={data_file}", "-o", str(report)], project, env=env)
    if not report.exists():
        raise RuntimeError(f"coverage wrote no JSON: {(result.stdout + result.stderr).strip()[-500:]}")
    hits: dict[str, dict[int, int]] = {}
    for path, data in json.loads(report.read_text())["files"].items():
        rel = Path(path).resolve().relative_to(project.resolve()).as_posix() if Path(path).is_absolute() else Path(path).as_posix()
        hits[rel] = {**{n: 1 for n in data["executed_lines"]}, **{n: 0 for n in data["missing_lines"]}}
    return hits
