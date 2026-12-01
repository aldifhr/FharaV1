"""Helpers shared by adapters."""
from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path


def run(
    cmd: list[str],
    cwd: Path,
    timeout: int | None = 900,
    env: dict[str, str] | None = None,
) -> subprocess.CompletedProcess:
    """Run a tool, echoing the command to stderr. Exit codes are left to the caller."""
    print(f"  $ {' '.join(cmd)}", file=sys.stderr)
    full_env = {**os.environ, **env} if env else None
    return subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, timeout=timeout, env=full_env)
