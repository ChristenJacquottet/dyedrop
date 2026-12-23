import numpy as np
import pytest

from dyedrop_worker.errors import StageError
from dyedrop_worker.reconstruction.frames import laplacian_variance, select_frames, validate_probe
from dyedrop_worker.reconstruction.geometry import (
    coverage,
    fit_plane,
    normalization,
    product_inliers,
    split_views,
    transform_points,
)


def probe(**changes):
    video = {
        "codec_type": "video",
        "codec_name": "hevc",
        "width": 1920,
        "height": 1080,
        "duration": "30",
        "avg_frame_rate": "30000/1001",
    }
    video.update(changes)
    return {"streams": [video], "format": {"duration": "30"}}


def test_laplacian_distinguishes_flat_and_sharp_images():
    from PIL import Image, ImageFilter

    sharp = np.zeros((64, 64), dtype=np.uint8)
    sharp[16:48, 16:48] = 255
    blurred = np.array(Image.fromarray(sharp).filter(ImageFilter.BoxBlur(3)))
    assert laplacian_variance(np.full((64, 64), 127)) == 0
    assert laplacian_variance(sharp) > 10 * laplacian_variance(blurred)


@pytest.mark.parametrize(
    "changes,code",
    [
        ({"duration": "14.99"}, "E_VIDEO_TOO_SHORT"),
        ({"duration": "181"}, "E_VIDEO_TOO_LONG"),
        ({"height": 719}, "E_VIDEO_LOW_RES"),
        ({"avg_frame_rate": "23/1"}, "E_VIDEO_INVALID"),
        ({"codec_name": "av1"}, "E_VIDEO_INVALID"),
    ],
)
def test_video_limits_have_actionable_codes(changes, code):
    with pytest.raises(StageError) as raised:
        validate_probe(probe(**changes))
    assert raised.value.code == code


def test_hdr_and_fractional_frame_rate_are_preserved_for_conversion():
    result = validate_probe(probe(color_transfer="smpte2084"))
    assert result["hdr"]
    assert 29.9 < result["fps"] < 30


def test_probe_timeout_is_an_actionable_invalid_video(tmp_path, monkeypatch):
    import subprocess

    import dyedrop_worker.reconstruction.frames as frames

    def timeout(*args, **kwargs):
        raise subprocess.TimeoutExpired("ffprobe", 30)

    monkeypatch.setattr(frames, "command", timeout)
    with pytest.raises(StageError, match="E_VIDEO_INVALID"):
        frames.ingest(tmp_path / "capture.mp4", tmp_path)


def test_sharp_selection_covers_timeline_and_rejects_bad_windows():
    scores = np.tile([10, 12, 40, 9, 8], 120).astype(float)
    scores[: 20 * 5] = 1
    indices, ratio = select_frames(scores, 120)
    assert indices == [i * 5 + 2 for i in range(20, 120)]
    assert ratio == pytest.approx(1 / 6)
    scores[: 60 * 5] = 1
    with pytest.raises(StageError, match="E_TOO_BLURRY"):
        select_frames(scores, 120)
    with pytest.raises(StageError, match="E_TOO_BLURRY"):
        select_frames(np.zeros(600), 120)


def test_plane_fit_resists_outliers_and_normalization_preserves_ground():
    rng = np.random.default_rng(7)
    normal = np.array([0.2, 0.97, 0.1])
    normal /= np.linalg.norm(normal)
    xz = rng.uniform(-2, 2, (250, 2))
    background = np.c_[xz[:, 0], (-0.3 - xz @ normal[[0, 2]]) / normal[1], xz[:, 1]]
    background += rng.normal(0, 0.0001, background.shape)
    background = np.r_[background, rng.uniform(-2, 2, (30, 3))]
    cameras = normal[None] * 3 + rng.uniform(-1, 1, (20, 3))
    fitted, offset = fit_plane(background, cameras)
    assert fitted @ normal > 0.999
    assert offset == pytest.approx(0.3, abs=0.001)
    product = rng.uniform(-0.2, 0.2, (100, 3)) + normal[None] * 0.4
    transform = normalization(product, fitted, offset)
    result = transform_points(product, transform)
    assert np.linalg.norm(result, axis=1).max() == pytest.approx(1)
    anchor = -offset * fitted
    assert transform_points(anchor[None], transform)[0, 1] == pytest.approx(0, abs=1e-6)
    assert result[:, 1].min() > 0


def test_coverage_handles_azimuth_wrap_and_missing_top():
    angles = np.linspace(0, 2 * np.pi, 40, endpoint=False)
    centers = np.c_[np.sin(angles) * 3, np.full(40, 3), np.cos(angles) * 3]
    assert coverage(centers)["warnings"] == []
    centers = centers[:15]
    centers[:, 1] = 0.2
    assert set(coverage(centers)["warnings"]) == {"W_COVERAGE_BACK", "W_COVERAGE_TOP"}


def test_product_extent_excludes_below_plane_and_far_triangulations():
    rng = np.random.default_rng(13)
    product = rng.uniform([-1, 0.02, -0.3], [1, 0.7, 0.3], (300, 3))
    points = np.r_[product, [[0.1, -2, 0.2], [20, 0.2, 15]]]
    keep = product_inliers(points, np.array([0, 1, 0]), 0)
    assert keep[:300].all()
    assert not keep[300:].any()


def test_every_tenth_view_split_excludes_repeated_training_camera_poses():
    views = np.repeat(np.eye(4)[None], 21, axis=0)
    views[:, 0, 3] = np.arange(21) * 0.2
    views[:, 2, 3] = 3
    views[1] = views[0]
    test, train, duplicates = split_views(views)
    assert test == [0, 10, 20]
    assert duplicates == [1]
    assert len(train) == 17 and set(train).isdisjoint(test)


def test_footprint_center_does_not_follow_uneven_feature_density():
    points = np.repeat([[0.3, 1.2, 0.15]], 30, axis=0)
    corners = np.array([[-1, 1.1, -0.3], [-1, 1.1, 0.3], [1, 1.1, -0.3], [1, 1.1, 0.3]])
    points = np.r_[points, corners]
    transform = normalization(points, np.array([0.0, 2, 0]), -2)
    normalized = transform_points(points, transform)
    assert np.allclose(normalized[:, [0, 2]].min(0) + normalized[:, [0, 2]].max(0), 0)
    assert transform_points(np.array([[0, 1, 0]]), transform)[0, 1] == pytest.approx(0)
