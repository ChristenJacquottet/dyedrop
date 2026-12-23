from dataclasses import replace

import pytest

from dyedrop_worker.pipeline.stage import StageContext, run_stages
from dyedrop_worker.profiles import PROFILES


class FileStage:
    resumable = True
    name = "train"
    title = "Building the model"
    version = 1

    def __init__(self):
        self.fail = True
        self.resumed = False

    def inputs(self, ctx):
        return {}

    def run(self, ctx):
        checkpoint = ctx.stage_dir(self.name) / "checkpoint.txt"
        self.resumed = checkpoint.exists()
        checkpoint.write_text("partial")
        if self.fail:
            raise RuntimeError("interrupted")
        return {}


def test_preserves_matching_partial_work_and_invalidates_changed_profile(tmp_path):
    ctx = StageContext(tmp_path, PROFILES["draft"])
    stage = FileStage()
    with pytest.raises(RuntimeError):
        run_stages([stage], ctx)
    stage.fail = False
    run_stages([stage], ctx)
    assert stage.resumed
    ctx.profile = replace(ctx.profile, iterations=8000)
    run_stages([stage], ctx)
    assert not stage.resumed


def test_missing_output_reruns_stage(tmp_path):
    ctx = StageContext(tmp_path, PROFILES["draft"])
    stage = FileStage()
    stage.fail = False
    run_stages([stage], ctx)
    (tmp_path / "train/checkpoint.txt").unlink()
    assert not run_stages([stage], ctx)[0].skipped


def test_rejects_escaping_stage_name_before_writing(tmp_path):
    stage = FileStage()
    stage.name = "../outside"
    with pytest.raises(ValueError, match="safe directory"):
        run_stages([stage], StageContext(tmp_path, PROFILES["draft"]))
