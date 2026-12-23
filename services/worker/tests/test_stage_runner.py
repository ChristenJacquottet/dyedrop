import json

import pytest

from dyedrop_worker.errors import StageError
from dyedrop_worker.pipeline.stage import DONE_FILE, StageContext, run_stages
from dyedrop_worker.profiles import PROFILES


class Counting:
    version = 1

    def __init__(self, name: str, setting: int = 0, fail: bool = False) -> None:
        self.name = name
        self.title = name.title()
        self.setting = setting
        self.fail = fail
        self.runs = 0

    def inputs(self, ctx):
        return {"setting": self.setting}

    def run(self, ctx):
        self.runs += 1
        if self.fail:
            raise StageError("E_TOO_BLURRY", "test")
        (ctx.stage_dir(self.name) / "out.txt").write_text("ok")
        return {"runs": self.runs}


@pytest.fixture
def ctx(tmp_path):
    return StageContext(workdir=tmp_path, profile=PROFILES["draft"])


def test_completed_stages_are_skipped_on_retry(ctx):
    frames, masks = Counting("frames"), Counting("masks")
    run_stages([frames, masks], ctx)
    results = run_stages([frames, masks], ctx)
    assert (frames.runs, masks.runs) == (1, 1)
    assert all(r.skipped for r in results)


def test_artifact_hashing_does_not_read_entire_files(ctx, monkeypatch):
    from pathlib import Path

    def forbidden_read(*args, **kwargs):
        raise AssertionError("Artifacts must be streamed")

    monkeypatch.setattr(Path, "read_bytes", forbidden_read)
    stage = Counting("frames")
    run_stages([stage], ctx)
    assert run_stages([stage], ctx)[0].skipped


def test_changing_an_early_stage_reruns_later_stages(ctx):
    frames, masks = Counting("frames"), Counting("masks")
    run_stages([frames, masks], ctx)
    frames.setting = 1
    run_stages([frames, masks], ctx)
    assert (frames.runs, masks.runs) == (2, 2)


def test_failed_stage_is_not_marked_done_and_resumes_there(ctx):
    frames, masks = Counting("frames"), Counting("masks", fail=True)
    with pytest.raises(StageError) as raised:
        run_stages([frames, masks], ctx)
    assert raised.value.code == "E_TOO_BLURRY"
    assert "blurry" in raised.value.user_message
    assert not (ctx.stage_dir("masks") / DONE_FILE).exists()

    masks.fail = False
    run_stages([frames, masks], ctx)
    assert (frames.runs, masks.runs) == (1, 2)
    done = json.loads((ctx.stage_dir("masks") / DONE_FILE).read_text())
    assert done["metrics"] == {"runs": 2}


def test_non_resumable_retry_clears_partial_database_and_stale_models(ctx):
    class InterruptedSfm(Counting):
        def run(self, context):
            self.runs += 1
            directory = context.stage_dir(self.name)
            assert not (directory / "database.db").exists()
            assert not (directory / "global_mapper").exists()
            (directory / "database.db").write_bytes(b"partial database")
            stale = directory / "global_mapper/stale"
            stale.mkdir(parents=True)
            (stale / "images.bin").write_bytes(b"stale reconstruction")
            if self.runs == 1:
                raise StageError("E_INTERNAL", "interrupted")
            return {"fresh_attempt": True}

    sfm = InterruptedSfm("sfm")
    with pytest.raises(StageError):
        run_stages([sfm], ctx)
    result = run_stages([sfm], ctx)
    assert sfm.runs == 2 and result[0].metrics["fresh_attempt"]
