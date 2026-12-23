"""Reports progress, metrics and artifacts to the watch page (docs/HANDOFF.md).

Events are appended to `<watch dir>/events.jsonl`; the watch server reads that file.
The watch directory is shared by every worktree of the repository.
"""

from __future__ import annotations

import json
import os
import shutil
from datetime import UTC, datetime
from pathlib import Path


def find_watch_dir(start: Path | None = None) -> Path | None:
    """`$DYEDROP_WATCH_DIR`, or `.watch/` beside the main checkout's `.git` directory."""
    env = os.environ.get("DYEDROP_WATCH_DIR")
    if env:
        return Path(env)
    for directory in [start or Path.cwd(), *(start or Path.cwd()).resolve().parents]:
        git = directory / ".git"
        if git.is_dir():
            return directory / ".watch"
        if git.is_file():  # a linked worktree: follow it back to the main checkout
            git_dir = Path(git.read_text(encoding="utf-8").split("gitdir:", 1)[1].strip())
            common = (
                git_dir / (git_dir / "commondir").read_text(encoding="utf-8").strip()
            ).resolve()
            return common.parent / ".watch"
    return None


class Reporter:
    def __init__(self, task: str, watch_dir: Path | None) -> None:
        self.task = task
        self.watch_dir = watch_dir

    @classmethod
    def disabled(cls) -> Reporter:
        return cls("-", None)

    @classmethod
    def for_task(cls, task: str | None = None) -> Reporter:
        return cls(task or os.environ.get("DYEDROP_TASK", "-"), find_watch_dir())

    def _emit(self, kind: str, **fields: object) -> None:
        if self.watch_dir is None:
            return
        event = {
            "ts": datetime.now(UTC).isoformat(timespec="seconds"),
            "task": self.task,
            "kind": kind,
            **{k: v for k, v in fields.items() if v is not None},
        }
        self.watch_dir.mkdir(parents=True, exist_ok=True)
        with (self.watch_dir / "events.jsonl").open("a", encoding="utf-8") as f:
            f.write(json.dumps(event) + "\n")

    def progress(self, msg: str) -> None:
        self._emit("progress", msg=msg)

    def metric(self, run: str, step: float, **values: float) -> None:
        self._emit("metric", run=run, step=step, values=values)

    def artifact(self, source: Path, msg: str | None = None) -> None:
        """Copy an image, video or JSON file into the watch page's gallery."""
        if self.watch_dir is None:
            return
        relative = f"{self.task}/{source.name}"
        target = self.watch_dir / "artifacts" / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, target)
        self._emit("artifact", path=relative, msg=msg)
