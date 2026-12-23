"""Bounded subprocess and durable file boundaries for reconstruction."""

from __future__ import annotations

import hashlib
import json
import os
import subprocess
from pathlib import Path
from typing import Any


def digest(path: Path) -> str:
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def write_json(path: Path, value: Any) -> None:
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(json.dumps(value, indent=2, allow_nan=False), encoding="utf-8")
    os.replace(temporary, path)


def read_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def command(args: list[str], *, timeout: int = 600, log: Path | None = None) -> str:
    try:
        result = subprocess.run(args, capture_output=True, timeout=timeout, check=False)
    except subprocess.TimeoutExpired as error:
        if log:
            log.write_bytes((error.stdout or b"") + b"\n" + (error.stderr or b""))
        raise RuntimeError(f"{args[0]} timed out after {timeout}s; inspect {log}") from error
    if log:
        log.write_bytes(result.stdout + b"\n" + result.stderr)
    if result.returncode:
        raise RuntimeError(f"{args[0]} exited {result.returncode}; inspect {log or 'stage log'}")
    return result.stdout.decode("utf-8", errors="replace")
