"""The stage contract and the runner that makes a pipeline resumable (SPEC.md §6.2, §10.2).

A stage owns one directory under the work directory and finishes by writing `_done.json`.
The runner skips a stage whose `_done.json` matches its current inputs, so a retried
job continues where it stopped. Reconstruction tasks implement `Stage`; they never
write `_done.json` themselves.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import time
from collections.abc import Callable, Sequence
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any, Protocol

from ..profiles import Profile
from ..watch import Reporter

DONE_FILE = "_done.json"


@dataclass
class StageContext:
    workdir: Path
    profile: Profile
    reporter: Reporter = field(default_factory=Reporter.disabled)

    def stage_dir(self, name: str) -> Path:
        return self.workdir / name


class Stage(Protocol):
    name: str
    """Directory name, and the stage key in progress events."""
    title: str
    """What the user sees while it runs, e.g. "Picking sharp frames" (SPEC.md §5.4)."""
    version: int
    """Bump when the stage's output for the same inputs would change."""
    resumable: bool
    """Opt in only when run() restores matching incomplete work safely."""

    def inputs(self, ctx: StageContext) -> dict[str, Any]:
        """Everything the output depends on besides upstream stages. JSON-serializable."""
        ...

    def run(self, ctx: StageContext) -> dict[str, Any]:
        """Write outputs into `ctx.stage_dir(self.name)`. Return metrics for `_done.json`.

        Raise `StageError` for a failure the user can fix.
        """
        ...


@dataclass(frozen=True)
class StageResult:
    name: str
    skipped: bool
    seconds: float
    metrics: dict[str, Any]


def _fingerprint(stage: Stage, ctx: StageContext, upstream: str) -> str:
    payload = {
        "stage": stage.name,
        "version": stage.version,
        "profile": asdict(ctx.profile),
        "inputs": stage.inputs(ctx),
        "upstream": upstream,
    }
    return hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()


def _read_done(stage_dir: Path) -> dict[str, Any] | None:
    try:
        record = json.loads((stage_dir / DONE_FILE).read_text(encoding="utf-8"))
        return record if isinstance(record, dict) else None
    except (FileNotFoundError, json.JSONDecodeError):
        return None


def _artifacts(directory: Path) -> dict[str, str]:
    """Content evidence for outputs, excluding the runner's own atomic markers."""
    return {
        path.relative_to(directory).as_posix(): _hash_file(path)
        for path in sorted(directory.rglob("*"))
        if path.is_file() and path.name not in {DONE_FILE, DONE_FILE + ".tmp", "_inputs.json"}
    }


def _hash_file(path: Path) -> str:
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def run_stages(
    stages: Sequence[Stage],
    ctx: StageContext,
    *,
    on_complete: Callable[[StageResult], None] | None = None,
) -> list[StageResult]:
    """Run stages in order, skipping those already done for the same inputs.

    A stage's fingerprint includes the fingerprint of the stage before it, so redoing
    an early stage redoes everything after it.
    """
    results: list[StageResult] = []
    upstream = ""
    names = [stage.name for stage in stages]
    if len(set(names)) != len(names) or any(not re.fullmatch(r"[a-z][a-z0-9_]*", n) for n in names):
        raise ValueError("Stage names must be unique safe directory names")
    for index, stage in enumerate(stages):
        fingerprint = _fingerprint(stage, ctx, upstream)
        stage_dir = ctx.stage_dir(stage.name)
        if stage_dir.resolve().parent != ctx.workdir.resolve():
            raise ValueError("Stage directories must stay inside the work directory")
        done = _read_done(stage_dir)
        if (
            done is not None
            and done.get("fingerprint") == fingerprint
            and done.get("artifacts") == _artifacts(stage_dir)
        ):
            results.append(StageResult(stage.name, True, 0.0, done.get("metrics", {})))
        else:
            try:
                partial = json.loads((stage_dir / "_inputs.json").read_text(encoding="utf-8"))
            except (FileNotFoundError, json.JSONDecodeError):
                partial = None
            if stage_dir.is_symlink():
                raise ValueError("Stage directories must not be symlinks")
            if stage_dir.exists() and (
                done is not None or partial != fingerprint or not getattr(stage, "resumable", False)
            ):
                shutil.rmtree(stage_dir)
            stage_dir.mkdir(parents=True, exist_ok=True)
            inputs_tmp = stage_dir / "_inputs.json.tmp"
            inputs_tmp.write_text(json.dumps(fingerprint), encoding="utf-8")
            os.replace(inputs_tmp, stage_dir / "_inputs.json")
            ctx.reporter.progress(f"{stage.title} ({index + 1}/{len(stages)})")
            started = time.monotonic()
            metrics = stage.run(ctx)
            seconds = time.monotonic() - started
            record = {
                "stage": stage.name,
                "version": stage.version,
                "fingerprint": fingerprint,
                "seconds": round(seconds, 3),
                "metrics": metrics,
                "artifacts": _artifacts(stage_dir),
            }
            temporary = stage_dir / (DONE_FILE + ".tmp")
            temporary.write_text(json.dumps(record, indent=2), encoding="utf-8")
            os.replace(temporary, stage_dir / DONE_FILE)
            results.append(StageResult(stage.name, False, seconds, metrics))
            done = record
        if on_complete is not None:
            on_complete(results[-1])
        upstream = hashlib.sha256(
            json.dumps([fingerprint, done["artifacts"]], sort_keys=True).encode()
        ).hexdigest()
    return results
