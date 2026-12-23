import json
import subprocess

import numpy as np
import pytest

from dyedrop_worker.errors import StageError
from dyedrop_worker.reconstruction import files, frames, sfm


def test_command_timeout_preserves_partial_diagnostics(tmp_path, monkeypatch):
    def timeout(*args, **kwargs):
        raise subprocess.TimeoutExpired("colmap", 3, output=b"partial", stderr=b"progress")

    monkeypatch.setattr(subprocess, "run", timeout)
    log = tmp_path / "mapper.log"
    with pytest.raises(RuntimeError, match="timed out"):
        files.command(["colmap"], timeout=3, log=log)
    assert log.read_bytes() == b"partial\nprogress"


@pytest.mark.parametrize(
    "failure", [RuntimeError("decode failure"), subprocess.TimeoutExpired("ffmpeg", 600)]
)
def test_transcode_failures_are_actionable_with_duration_scaled_budget(
    tmp_path, monkeypatch, failure
):
    probe = {
        "streams": [
            {
                "codec_type": "video",
                "codec_name": "hevc",
                "width": 3840,
                "height": 2160,
                "duration": "180",
                "avg_frame_rate": "30/1",
                "color_transfer": "smpte2084",
            }
        ],
    }

    def command(args, **kwargs):
        if args[0] == "ffprobe":
            return json.dumps(probe)
        assert kwargs["timeout"] == 7200
        raise failure

    monkeypatch.setattr(frames, "command", command)
    with pytest.raises(StageError, match="E_VIDEO_INVALID"):
        frames.ingest(tmp_path / "video.mov", tmp_path)


def test_mapper_timeout_reaches_incremental_fallback(tmp_path, monkeypatch):
    images = tmp_path / "images"
    images.mkdir()
    for index in range(20):
        (images / f"{index}.jpg").touch()
    output = tmp_path / "sfm"
    output.mkdir()
    calls = []

    def command(args, **kwargs):
        calls.append(args[1])
        if args[1] == "global_mapper":
            raise subprocess.TimeoutExpired("colmap", 3600)
        if args[1] == "mapper":
            model = output / "mapper/0"
            model.mkdir()
            (model / "images.bin").touch()
        return ""

    monkeypatch.setattr(sfm, "command", command)
    monkeypatch.setattr(
        sfm,
        "_text_model",
        lambda path: {
            "images": dict.fromkeys(range(20)),
            "points": {1: {"error": 0.2}},
        },
    )
    report = sfm.reconstruct(images, output)
    assert calls.index("global_mapper") < calls.index("mapper")
    assert report["mapper"] == "mapper" and report["registered"] == 20


def test_feature_timeout_has_camera_recovery_error_code(tmp_path, monkeypatch):
    def timeout(*args, **kwargs):
        raise subprocess.TimeoutExpired("colmap", 1800)

    monkeypatch.setattr(sfm, "command", timeout)
    with pytest.raises(StageError, match="E_SFM_LOW_REGISTRATION"):
        sfm.reconstruct(tmp_path, tmp_path)


def test_refinement_component_includes_connected_parts_and_excludes_detached_clutter():
    trusted = np.array([[x, 0.4, z] for x in [-0.5, -0.25, 0, 0.25, 0.5] for z in [-0.1, 0.1]])
    missed = np.array([[0.5, y, 0.1] for y in [0.35, 0.3, 0.25, 0.2]])
    clutter = np.array([[0.0, 0.4, 0.45], [0.03, 0.4, 0.45]])
    xyz = np.r_[trusted, missed, clutter]
    model = {
        "points": {
            i: {"xyz": point, "error": 0.1, "track": [[1, 0], [2, 0], [3, 0]]}
            for i, point in enumerate(xyz)
        }
    }
    connected = sfm.connected_product_points(model, trusted, np.array([0, 1, 0]), 0)
    assert set(range(len(trusted) + len(missed))) <= connected
    assert set(range(len(trusted) + len(missed), len(xyz))).isdisjoint(connected)
