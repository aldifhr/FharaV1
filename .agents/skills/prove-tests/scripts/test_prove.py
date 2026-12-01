#!/usr/bin/env python3
"""Unit tests for prove.py core logic, mutate_fallback, and zero-dependency adapter fallbacks."""
from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parent
sys.path.insert(0, str(SCRIPTS))

import mutate_fallback
import prove
from adapters import python as py_adapter
from adapters import rust as rust_adapter
from adapters import swift as swift_adapter
from adapters import ts as ts_adapter


class ProveCoreTests(unittest.TestCase):
    def test_suppress_flags_unconditional_skips_and_ignores_conditional_playwright(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            spec = root / "modal.spec.ts"
            spec.write_text(
                "\n".join([
                    "import { test } from '@playwright/test';",
                    "test.skip(isMobile, 'desktop only');",
                    "test.skip(browserName === 'webkit', 'known upstream issue');",
                    "test.skip('broken checkout flow', async () => {});",
                    "it.skip('skipped unit test', () => {});",
                    "test.skip(true, 'disabled unconditionally');",
                    "// Stryker disable next-line all",
                ]) + "\n",
                encoding="utf-8",
            )
            found = prove.check_suppress(ts_adapter, root, {"modal.spec.ts": set(range(1, 8))})
            flagged_lines = [item["line"] for item in found]
            self.assertEqual(flagged_lines, [4, 5, 6, 7])
            self.assertEqual([item["kind"] for item in found], ["test-skip", "test-skip", "test-skip", "mutation"])

    def test_arid_ui_filters_jsx_style_and_keeps_logic(self) -> None:
        self.assertTrue(
            prove.is_arid_ui_mutant("src/Card.tsx", '  className="flex gap-2 bg-slate-900"', 'StringLiteral: ""')
        )
        self.assertFalse(
            prove.is_arid_ui_mutant("src/Card.tsx", "  const price = raw / 10 ** decimals;", "ArithmeticOperator: *")
        )
        self.assertFalse(
            prove.is_arid_ui_mutant("src/pricing.ts", '  className="not-jsx"', 'StringLiteral: ""')
        )

    def test_summarize_ranks_high_signal_mutants_before_low_signal(self) -> None:
        report = {
            "meta": {"path": ".", "base": "main", "lang": "ts", "elapsed_seconds": 2.0, "errors": {}, "notes": []},
            "mutants": [
                {"file": "src/a.tsx", "line": 10, "mutation": 'StringLiteral: ""', "status": "survived", "covered": True},
                {"file": "src/a.tsx", "line": 12, "mutation": "ArithmeticOperator: raw * 10", "status": "survived", "covered": True},
            ],
        }
        md = prove.summarize(report)
        self.assertLess(md.index("ArithmeticOperator"), md.index("Low-signal literal survivors (1):"))

    def test_mutate_fallback_boundary_filter_and_cap(self) -> None:
        line = "if amount >= min_amount && count <= limit {"
        all_muts = mutate_fallback.line_mutants(line, "c-like")
        boundary_only = mutate_fallback.line_mutants(line, "c-like", operators_filter={"boundary"})
        self.assertGreater(len(all_muts), len(boundary_only))
        self.assertEqual(
            [desc for desc, _ in boundary_only],
            ["relational: >= -> >", "relational: <= -> <"],
        )

    def test_rust_inline_test_fn_spans(self) -> None:
        src = "\n".join([
            "pub fn add(a: i32, b: i32) -> i32 { a + b }",
            "#[cfg(test)]",
            "mod tests {",
            "    #[test]",
            "    fn works() {",
            "        assert_eq!(super::add(1, 2), 3);",
            "    }",
            "",
            "    #[test]",
            "    fn broken() {",
            "        super::missing_api();",
            "    }",
            "}",
        ])
        spans = rust_adapter.inline_test_fn_spans(src)
        self.assertEqual(spans, [(4, 7, "works"), (9, 12, "broken")])

    def test_ts_parent_escaping_imports_and_playwright_detection(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            pkg = root / "pwa"
            (pkg / "src").mkdir(parents=True)
            (pkg / "package.json").write_text('{"devDependencies": {"@playwright/test": "^1.0.0"}}\n', encoding="utf-8")
            (pkg / "playwright.config.ts").write_text("export default { testDir: './tests' };\n", encoding="utf-8")
            (pkg / "src" / "a.ts").write_text("import { x } from '../../api/shared';\nexport const y = x;\n", encoding="utf-8")
            self.assertTrue(ts_adapter.has_playwright(pkg))
            self.assertEqual(ts_adapter.playwright_test_dir(pkg), "tests")
            self.assertTrue(ts_adapter.is_playwright_file(pkg, "tests/visual.spec.ts"))
            self.assertFalse(ts_adapter.is_playwright_file(pkg, "src/ui/Modal.test.tsx"))
            self.assertTrue(ts_adapter.has_parent_escaping_imports(pkg, {"src/a.ts": [(1, 2)]}))
            self.assertIn("--exclude", ts_adapter.vitest_playwright_excludes(pkg))

    def test_swift_xctest_output_parser(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            pkg = Path(tmp)
            (pkg / "Tests" / "DemoTests").mkdir(parents=True)
            test_file = pkg / "Tests" / "DemoTests" / "MathTests.swift"
            test_file.write_text(
                "import XCTest\nfinal class MathTests: XCTestCase {\n    func testAdds() {}\n}\n",
                encoding="utf-8",
            )
            out = "Test Case '-[DemoTests.MathTests testAdds]' passed (0.001 seconds).\n"
            parsed = swift_adapter.parse_xctest_output(pkg, out, None)
            self.assertEqual(
                parsed,
                [{"id": "Tests/DemoTests/MathTests.swift > MathTests > testAdds",
                  "file": "Tests/DemoTests/MathTests.swift", "line": 3, "status": "passed"}],
            )

    def test_bare_python_repo_fast_and_mutate_fallback_and_triage_preservation(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp) / "repo"
            (repo / "src").mkdir(parents=True)
            (repo / "tests").mkdir(parents=True)
            (repo / "pyproject.toml").write_text('[project]\nname = "bare"\nversion = "0.1.0"\n', encoding="utf-8")
            (repo / "src" / "__init__.py").write_text("", encoding="utf-8")
            (repo / "src" / "calc.py").write_text("def eligible(x: int) -> bool:\n    return False\n", encoding="utf-8")
            (repo / "tests" / "test_calc.py").write_text(
                "import unittest\nfrom src.calc import eligible\n\n"
                "class T(unittest.TestCase):\n    def test_low(self):\n        self.assertFalse(eligible(5))\n",
                encoding="utf-8",
            )
            for cmd in (
                ["git", "init"],
                ["git", "config", "user.email", "t@example.com"],
                ["git", "config", "user.name", "T"],
                ["git", "add", "."],
                ["git", "commit", "-m", "base"],
            ):
                subprocess.run(cmd, cwd=repo, check=True, capture_output=True)
            base_sha = subprocess.run(["git", "rev-parse", "HEAD"], cwd=repo, text=True, capture_output=True, check=True).stdout.strip()

            # Add >= boundary check with test that does NOT pin the exact boundary x == 10
            (repo / "src" / "calc.py").write_text("def eligible(x: int) -> bool:\n    return x >= 10\n", encoding="utf-8")
            (repo / "tests" / "test_calc.py").write_text(
                "import unittest\nfrom src.calc import eligible\n\n"
                "class T(unittest.TestCase):\n"
                "    def test_high(self):\n        self.assertTrue(eligible(20))\n"
                "    def test_low(self):\n        self.assertFalse(eligible(5))\n",
                encoding="utf-8",
            )

            report_path = Path(tmp) / "report.json"
            fast_res = subprocess.run(
                [sys.executable, str(SCRIPTS / "prove.py"), "fast", "--base", base_sha, "--path", str(repo), "--out", str(report_path)],
                text=True,
                capture_output=True,
                check=False,
            )
            self.assertEqual(fast_res.returncode, 0, fast_res.stderr)
            fast_data = json.loads(report_path.read_text(encoding="utf-8"))
            self.assertIn("revert", fast_data)
            self.assertNotIn("mutants", fast_data)

            # Mutate via zero-dependency fallback should catch unpinned `>= -> >`
            mut_res = subprocess.run(
                [sys.executable, str(SCRIPTS / "prove.py"), "mutate", "--base", base_sha, "--path", str(repo),
                 "--out", str(report_path), "--max-mutants", "5"],
                text=True,
                capture_output=True,
                check=False,
            )
            self.assertEqual(mut_res.returncode, 0, mut_res.stderr)
            mut_data = json.loads(report_path.read_text(encoding="utf-8"))
            survivors = [m["mutation"] for m in mut_data["mutants"] if m["status"] == "survived"]
            self.assertIn("relational: >= -> >", survivors)

            # --strict must reject unreviewed smells even after accepting mutants, and reject placeholder reasons
            bad_triage = subprocess.run(
                [sys.executable, str(SCRIPTS / "prove.py"), "triage", "--out", str(report_path),
                 "--accept", "mutants:0", "--reason", "fine"],
                text=True,
                capture_output=True,
                check=False,
            )
            self.assertNotEqual(bad_triage.returncode, 0)

            for idx, m in enumerate(mut_data["mutants"]):
                if m["status"] == "survived":
                    tri = subprocess.run(
                        [sys.executable, str(SCRIPTS / "prove.py"), "triage", "--out", str(report_path),
                         "--accept", f"mutants:{idx}", "--reason", "accepted boundary in unit test"],
                        text=True,
                        capture_output=True,
                        check=False,
                    )
                    self.assertEqual(tri.returncode, 0, tri.stderr)

            # Still exits 2 because revert ran tests and smells_reviewed is not attested yet
            unreviewed = subprocess.run(
                [sys.executable, str(SCRIPTS / "prove.py"), "mutate", "--base", base_sha, "--path", str(repo),
                 "--out", str(report_path), "--strict", "--max-mutants", "5"],
                text=True,
                capture_output=True,
                check=False,
            )
            self.assertEqual(unreviewed.returncode, 2, unreviewed.stdout + unreviewed.stderr)

            # Mark smells reviewed via triage CLI and confirm --strict preserves acceptance and exits 0
            mark = subprocess.run(
                [sys.executable, str(SCRIPTS / "prove.py"), "triage", "--out", str(report_path), "--mark-smells-reviewed"],
                text=True,
                capture_output=True,
                check=False,
            )
            self.assertEqual(mark.returncode, 0, mark.stderr)

            # Shift line numbers by inserting a blank comment line at top of calc.py to verify line_hash persistence
            (repo / "src" / "calc.py").write_text("# shifted header\ndef eligible(x: int) -> bool:\n    return x >= 10\n", encoding="utf-8")
            strict_res = subprocess.run(
                [sys.executable, str(SCRIPTS / "prove.py"), "mutate", "--base", base_sha, "--path", str(repo),
                 "--out", str(report_path), "--strict", "--max-mutants", "5"],
                text=True,
                capture_output=True,
                check=False,
            )
            self.assertEqual(strict_res.returncode, 0, strict_res.stdout + strict_res.stderr)

    def test_merge_base_ignores_advancing_main_and_exact_base_overrides(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp) / "repo"
            repo.mkdir()
            for cmd in (
                ["git", "init", "-b", "main"],
                ["git", "config", "user.email", "t@example.com"],
                ["git", "config", "user.name", "T"],
            ):
                subprocess.run(cmd, cwd=repo, check=True, capture_output=True)
            (repo / "a.py").write_text("x = 1\n", encoding="utf-8")
            (repo / "b.py").write_text("y = 1\n", encoding="utf-8")
            subprocess.run(["git", "add", "."], cwd=repo, check=True, capture_output=True)
            subprocess.run(["git", "commit", "-m", "init"], cwd=repo, check=True, capture_output=True)

            # Feature branch edits only a.py
            subprocess.run(["git", "checkout", "-b", "feat"], cwd=repo, check=True, capture_output=True)
            (repo / "a.py").write_text("x = 2\n", encoding="utf-8")
            subprocess.run(["git", "add", "a.py"], cwd=repo, check=True, capture_output=True)
            subprocess.run(["git", "commit", "-m", "feat"], cwd=repo, check=True, capture_output=True)

            # Advance main on unrelated b.py
            subprocess.run(["git", "checkout", "main"], cwd=repo, check=True, capture_output=True)
            (repo / "b.py").write_text("y = 999\n", encoding="utf-8")
            subprocess.run(["git", "add", "b.py"], cwd=repo, check=True, capture_output=True)
            subprocess.run(["git", "commit", "-m", "main advance"], cwd=repo, check=True, capture_output=True)
            subprocess.run(["git", "checkout", "feat"], cwd=repo, check=True, capture_output=True)

            mb = prove.resolve_base_commit(repo, "main", exact_base=False)
            exact = prove.resolve_base_commit(repo, "main", exact_base=True)
            self.assertNotEqual(mb, exact)
            self.assertEqual(set(prove.changed_lines(repo, mb)), {"a.py"})
            self.assertEqual(set(prove.changed_lines(repo, exact)), {"a.py", "b.py"})

    def test_doctor_reports_detected_lang_and_tools(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp) / "repo"
            repo.mkdir()
            (repo / "pyproject.toml").write_text('[project]\nname = "doc"\nversion = "0.1.0"\n', encoding="utf-8")
            res = subprocess.run(
                [sys.executable, str(SCRIPTS / "prove.py"), "doctor", "--path", str(repo)],
                text=True,
                capture_output=True,
                check=False,
            )
            self.assertEqual(res.returncode, 0, res.stderr)
            self.assertIn("prove.py doctor (python", res.stdout)
            self.assertIn("[OK", res.stdout)

    def test_multiline_docstring_and_clike_comment_masking(self) -> None:
        py_src = 'def ok(x: int) -> bool:\n    """\n    Returns True when x >= 10 and y == 0.\n    """\n    if x >= 10:\n        return True\n    elif x == 5:\n        return False\n    return False\n'
        py_masked = mutate_fallback.mask_python_file(py_src)
        self.assertEqual(mutate_fallback.line_mutants(py_src.splitlines()[2], "python", masked_line=py_masked[2]), [])
        elif_muts = mutate_fallback.line_mutants(py_src.splitlines()[6], "python", masked_line=py_masked[6])
        self.assertTrue(any("not (x == 5)" in d for d, _ in elif_muts))

        rs_src = '/* multi-line comment\n   x >= 10 && y == 1\n*/\nlet s = r#"x >= 10"#;\nif x >= 10 { }\n'
        rs_masked = mutate_fallback.mask_clike_file(rs_src)
        self.assertEqual(mutate_fallback.line_mutants(rs_src.splitlines()[1], "c-like", masked_line=rs_masked[1]), [])
        self.assertEqual(mutate_fallback.line_mutants(rs_src.splitlines()[3], "c-like", masked_line=rs_masked[3]), [])
        self.assertTrue(len(mutate_fallback.line_mutants(rs_src.splitlines()[4], "c-like", masked_line=rs_masked[4])) >= 1)

    def test_pyproject_suppress_section_scoping_and_pep508_deps(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            pyproject = root / "pyproject.toml"
            pyproject.write_text(
                '[project]\n'
                'name = "demo"\n'
                'description = "Tool to exclude noisy files and ignore junk"\n'
                'dependencies = [\n'
                '    "fastapi[standard]>=0.115", # inline comment with ]\n'
                '    "tomli>=2.0; python_version < \'3.11\'",\n'
                '    # "commented-out>=1.0",\n'
                ']\n'
                '[tool.ruff]\n'
                'exclude = ["generated/**"]\n',
                encoding="utf-8",
            )
            sup = prove.check_suppress(py_adapter, root, {"pyproject.toml": set(range(1, 11))})
            self.assertEqual([item["line"] for item in sup], [10])
            deps = py_adapter.declared_dependencies(pyproject)
            self.assertEqual(deps, [("fastapi", 5), ("tomli", 6)])

    def test_python_env_overrides_editable_pth_in_revert_worktree(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            proj = Path(tmp) / "proj"
            (proj / "src").mkdir(parents=True)
            env = py_adapter._python_env(proj)
            parts = env["PYTHONPATH"].split(":")
            self.assertEqual(parts[0], str((proj / "src").resolve()))
            self.assertEqual(parts[1], str(proj.resolve()))

    def test_ts_solution_tsconfig_and_stryker_wrapper_root(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            proj = Path(tmp) / "app"
            proj.mkdir()
            (proj / "tsconfig.json").write_text(
                '{\n  // solution config\n  "files": [],\n  "references": [{ "path": "./tsconfig.app.json" }],\n}\n',
                encoding="utf-8",
            )
            (proj / "tsconfig.app.json").write_text('{"compilerOptions": {"strict": true}}\n', encoding="utf-8")
            self.assertEqual(ts_adapter._tsc_projects(proj), ["./tsconfig.app.json"])

            wrapper = ts_adapter._write_stryker_vitest_config(proj, Path(tmp), ["**/e2e/**"])
            content = wrapper.read_text(encoding="utf-8")
            self.assertIn(f"root: {json.dumps(str(proj.resolve()))}", content)

    def test_rust_workspace_paths_and_stacked_cfg_test_attributes(self) -> None:
        self.assertEqual(rust_adapter._workspace_diff_path("src/lib.rs", "crates/core"), "crates/core/src/lib.rs")
        self.assertEqual(rust_adapter._strip_workspace_prefix("crates/core/src/lib.rs", "crates/core"), "src/lib.rs")
        self.assertIsNone(rust_adapter._strip_workspace_prefix("crates/other/src/lib.rs", "crates/core"))

        src = "\n".join([
            "pub fn f() -> bool { true }",
            "#[cfg(test)]",
            "#[allow(clippy::unwrap_used)]",
            "mod tests {",
            "    #[rstest]",
            "    fn checks_braces() {",
            '        let s = "}";',
            "        assert_eq!(s.len(), 1);",
            "    }",
            "}",
        ])
        self.assertEqual(rust_adapter.inline_tests(src), [(2, 10)])
        self.assertEqual(rust_adapter.inline_test_fn_spans(src), [(5, 9, "checks_braces")])

    def test_swift_multi_binary_lcov_merge(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            proj = Path(tmp) / "pkg"
            (proj / "Sources").mkdir(parents=True)
            src = proj / "Sources" / "Calc.swift"
            src.write_text("let a = 1\nlet b = 2\n", encoding="utf-8")
            lcov = (
                f"SF:{src}\nDA:1,3\nDA:2,0\nend_of_record\n"
                f"SF:{src}\nDA:1,0\nDA:2,5\nend_of_record\n"
            )
            hits = swift_adapter.parse_lcov(lcov, proj)
            self.assertEqual(hits, {"Sources/Calc.swift": {1: 3, 2: 5}})


if __name__ == "__main__":
    unittest.main()
