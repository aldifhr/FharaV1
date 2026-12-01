"""A small line-based mutator for languages without a maintained mutation tool or targeted boundary passes.

It mutates only the changed lines it is given, one mutant at a time: apply the change, run the
build command (a failing build drops the mutant), run the test command (non-zero exit = killed),
then put the original file back. Uses Python `tokenize` for Python files and stateful block-comment
and raw-string scanning for C-like languages so docstrings and comments are never mutated. Installs
SIGTERM/SIGINT cleanup traps so killed runs never strand mutated code in the checkout.
"""
from __future__ import annotations

import io
import os
import re
import signal
import subprocess
import sys
import tokenize
from pathlib import Path

NO_MUTATE = re.compile(r"prove-tests:\s*no-mutate|mutants::skip|pragma:\s*no\s+mutate")
BOUNDARY = [(">=", ">"), ("<=", "<")]
RELATIONAL = [*BOUNDARY, (">", ">="), ("<", "<="), ("==", "!="), ("!=", "==")]
ARITHMETIC = [("+", "-"), ("-", "+"), ("*", "/"), ("/", "*"), ("%", "*")]
C_LIKE = (
    [("boundary" if (a, b) in BOUNDARY else "relational", re.compile(rf"(?<= ){re.escape(a)}(?= )"), b)
     for a, b in RELATIONAL]
    + [("boolean", re.compile(r"(?<= )&&(?= )"), "||"), ("boolean", re.compile(r"(?<= )\|\|(?= )"), "&&"),
       ("boolean", re.compile(r"\btrue\b"), "false"), ("boolean", re.compile(r"\bfalse\b"), "true"),
       ("boolean", re.compile(r"(?<![\w)\]!?])!(?=[\w(])"), "")]
    + [("arithmetic", re.compile(rf"(?<= ){re.escape(a)}(?= )"), b) for a, b in ARITHMETIC]
    + [("boolean", re.compile(r"(?<=\bif )(?!let\b|var\b|case\b)(.+?)(?= \{\s*$)"), r"!(\1)"),
       ("return-early", re.compile(r"(?<=\bguard )(?!let\b|var\b|case\b)(.+?)(?= else\b)"), "false")]
)
PYTHON = (
    [("boundary" if (a, b) in BOUNDARY else "relational", re.compile(rf"(?<= ){re.escape(a)}(?= )"), b)
     for a, b in RELATIONAL]
    + [("boolean", re.compile(r"(?<= )and(?= )"), "or"), ("boolean", re.compile(r"(?<= )or(?= )"), "and"),
       ("boolean", re.compile(r"\bTrue\b"), "False"), ("boolean", re.compile(r"\bFalse\b"), "True"),
       ("boolean", re.compile(r"\bnot "), "")]
    + [("arithmetic", re.compile(rf"(?<= ){re.escape(a)}(?= )"), b) for a, b in ARITHMETIC]
    + [("boolean", re.compile(r"(?<=\bif )(.+?)(?=:\s*$)"), r"not (\1)"),
       ("boolean", re.compile(r"(?<=\belif )(.+?)(?=:\s*$)"), r"not (\1)")]
)
OPERATORS = {"python": (PYTHON, "#"), "c-like": (C_LIKE, "//")}
CALL_ONLY = re.compile(r"^\s*(try\s+|await\s+)*[A-Za-z_][\w.]*\s*\(.*\)\s*;?\s*$")
KEYWORD_START = re.compile(r"^\s*(return|let|var|if|elif|guard|else|for|while|switch|case|func|def|throw|raise|assert|yield|import)\b")


def mask_python_file(text: str) -> list[str]:
    """Return lines with all Python string literals (including multi-line docstrings) and comments blanked out."""
    raw_lines = text.splitlines()
    masked = [list(line) for line in raw_lines]
    try:
        tokens = list(tokenize.generate_tokens(io.StringIO(text).readline))
    except tokenize.TokenError:
        return [mask(line, "#") for line in raw_lines]
    for tok in tokens:
        if tok.type not in (tokenize.STRING, tokenize.COMMENT):
            continue
        (srow, scol), (erow, ecol) = tok.start, tok.end
        for row in range(srow, erow + 1):
            if row - 1 >= len(masked):
                break
            line_chars = masked[row - 1]
            c_start = scol if row == srow else 0
            c_end = ecol if row == erow else len(line_chars)
            for col in range(max(0, c_start), min(len(line_chars), c_end)):
                line_chars[col] = " "
    return ["".join(chars) for chars in masked]


def mask_clike_file(text: str) -> list[str]:
    """Stateful masking for C-like/Rust/Swift/TS files handling /*...*/, //, quotes, backticks, and Rust raw strings."""
    lines = text.splitlines()
    out_lines: list[str] = []
    block_depth = 0
    raw_hashes: int | None = None
    in_backtick = False

    for line in lines:
        out: list[str] = []
        i = 0
        n = len(line)
        in_double = False
        while i < n:
            ch = line[i]
            if block_depth > 0:
                if line.startswith("/*", i):
                    block_depth += 1
                    out.append("  ")
                    i += 2
                elif line.startswith("*/", i):
                    block_depth -= 1
                    out.append("  ")
                    i += 2
                else:
                    out.append(" ")
                    i += 1
                continue
            if raw_hashes is not None:
                closing = '"' + ("#" * raw_hashes)
                if line.startswith(closing, i):
                    out.append(" " * len(closing))
                    i += len(closing)
                    raw_hashes = None
                else:
                    out.append(" ")
                    i += 1
                continue
            if in_backtick:
                if ch == "\\" and i + 1 < n:
                    out.append("  ")
                    i += 2
                    continue
                if ch == "`":
                    in_backtick = False
                out.append(" ")
                i += 1
                continue
            if in_double:
                if ch == "\\" and i + 1 < n:
                    out.append("  ")
                    i += 2
                    continue
                if ch == '"':
                    in_double = False
                out.append(" ")
                i += 1
                continue

            if line.startswith("//", i):
                out.append(" " * (n - i))
                break
            if line.startswith("/*", i):
                block_depth = 1
                out.append("  ")
                i += 2
                continue
            if ch == "r" and i + 1 < n and line[i + 1] in '#"':
                j = i + 1
                while j < n and line[j] == "#":
                    j += 1
                if j < n and line[j] == '"' and (i == 0 or not (line[i - 1].isalnum() or line[i - 1] == "_")):
                    raw_hashes = j - (i + 1)
                    out.append(" " * (j - i + 1))
                    i = j + 1
                    continue
            if ch == '"':
                in_double = True
                out.append(" ")
                i += 1
                continue
            if ch == "`":
                in_backtick = True
                out.append(" ")
                i += 1
                continue
            # Single-quoted char literal like 'a' or '\n' (avoid matching Rust lifetimes like &'a)
            if ch == "'":
                m_char = re.match(r"'(?:\\.|[^'\\])'", line[i:])
                if m_char:
                    out.append(" " * len(m_char.group(0)))
                    i += len(m_char.group(0))
                    continue
            out.append(ch)
            i += 1
        out_lines.append("".join(out)[:n])
    return out_lines


def mask(line: str, comment: str) -> str:
    """Single-line fallback masker (kept for direct unit tests)."""
    if comment == "#":
        return mask_python_file(line)[0] if line else ""
    return mask_clike_file(line)[0] if line else ""


def mask_file(text: str, lang: str) -> list[str]:
    if lang == "python":
        return mask_python_file(text)
    return mask_clike_file(text)


def line_mutants(
    line: str,
    lang: str,
    operators_filter: set[str] | None = None,
    masked_line: str | None = None,
) -> list[tuple[str, str]]:
    """Return (description, mutated line) pairs for one source line."""
    table, comment = OPERATORS.get(lang, OPERATORS["c-like"])
    code = masked_line if masked_line is not None else mask(line, comment)
    if not code.strip():
        return []
    found = []
    for name, pattern, replacement in table:
        if operators_filter is not None and name not in operators_filter:
            continue
        label = "relational" if name == "boundary" else name
        for match in pattern.finditer(code):
            new = line[: match.start()] + match.expand(replacement) + line[match.end():]
            found.append((f"{label}: {match.group(0).strip()} -> {match.expand(replacement).strip()}", new))
    if (operators_filter is None or "remove-call" in operators_filter) and CALL_ONLY.match(code) and not KEYWORD_START.match(code):
        indent = line[: len(line) - len(line.lstrip())]
        found.append(("remove-call", indent + ("pass" if lang == "python" else "")))
    return found


def run_step(cmd: list[str], cwd: Path, timeout: int, env: dict[str, str] | None = None) -> str:
    """Run one step and return 'ok', 'failed' or 'timeout'."""
    full_env = {**os.environ, **env} if env else None
    try:
        result = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, timeout=timeout, env=full_env)
    except subprocess.TimeoutExpired:
        return "timeout"
    return "ok" if result.returncode == 0 else "failed"


def mutate(
    project: Path,
    targets: dict[str, list[tuple[int, int]]],
    lang: str,
    test: list[str],
    build: list[str] | None = None,
    hits: dict[str, dict[int, int]] | None = None,
    timeout: int = 120,
    operators_filter: set[str] | None = None,
    max_mutants: int | None = None,
    env: dict[str, str] | None = None,
) -> list[dict]:
    """Mutate the target line ranges of each file and run the tests once per mutant.

    Preserves exact line endings (CRLF vs LF) and restores files even on SIGTERM/SIGINT.
    """
    results = []
    executed = 0
    for rel, ranges in sorted(targets.items()):
        if max_mutants is not None and executed >= max_mutants:
            break
        path = project / rel
        original_bytes = path.read_bytes()
        original_text = original_bytes.decode("utf-8", errors="replace")
        raw_lines_keep = original_text.splitlines(keepends=True)
        raw_lines = [ln.rstrip("\r\n") for ln in raw_lines_keep]
        endings = [ln[len(stripped):] for ln, stripped in zip(raw_lines_keep, raw_lines)]
        masked_lines = mask_file(original_text, lang)
        file_hits = (hits or {}).get(rel, {})

        def restore_file() -> None:
            if path.read_bytes() != original_bytes:
                path.write_bytes(original_bytes)

        prev_handlers: dict[int, object] = {}

        def handle_signal(signum: int, frame: object) -> None:
            restore_file()
            raise KeyboardInterrupt(f"interrupted by signal {signum}")

        for sig in (signal.SIGTERM, signal.SIGINT):
            try:
                prev_handlers[sig] = signal.getsignal(sig)
                signal.signal(sig, handle_signal)
            except (ValueError, OSError):
                pass

        try:
            for start, end in ranges:
                for n in range(start, end + 1):
                    if max_mutants is not None and executed >= max_mutants:
                        break
                    if n > len(raw_lines) or NO_MUTATE.search(raw_lines[n - 1]) or (n > 1 and NO_MUTATE.search(raw_lines[n - 2])):
                        continue
                    masked_line = masked_lines[n - 1] if n - 1 < len(masked_lines) else ""
                    for description, new_line in line_mutants(
                        raw_lines[n - 1], lang, operators_filter=operators_filter, masked_line=masked_line
                    ):
                        if max_mutants is not None and executed >= max_mutants:
                            break
                        item = {"file": rel, "line": n, "mutation": description}
                        if n in file_hits:
                            item["covered"] = file_hits[n] > 0
                            if not item["covered"]:
                                results.append({**item, "status": "survived"})
                                continue
                        executed += 1
                        mutated_chunks = (
                            raw_lines_keep[: n - 1]
                            + [new_line + endings[n - 1]]
                            + raw_lines_keep[n:]
                        )
                        path.write_bytes("".join(mutated_chunks).encode("utf-8"))
                        print(f"  mutant {rel}:{n} {description}", file=sys.stderr)
                        if build and run_step(build, project, timeout, env=env) != "ok":
                            continue
                        outcome = run_step(test, project, timeout, env=env)
                        status = {"ok": "survived", "failed": "killed", "timeout": "timeout"}[outcome]
                        results.append({**item, "status": status})
                if max_mutants is not None and executed >= max_mutants:
                    break
        finally:
            restore_file()
            for sig, prev in prev_handlers.items():
                try:
                    signal.signal(sig, prev)  # type: ignore[arg-type]
                except (ValueError, OSError):
                    pass
    return results
