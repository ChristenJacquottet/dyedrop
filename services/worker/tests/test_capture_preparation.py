from pathlib import Path

import numpy as np
import pytest

from dyedrop_worker.errors import StageError
from dyedrop_worker.profiles import PROFILES
from dyedrop_worker.reconstruction.capture import CaptureOptions, process_capture
from dyedrop_worker.reconstruction.files import read_json
from dyedrop_worker.reconstruction.mat import align_corners, marker_layout
from dyedrop_worker.reconstruction.segmentation import choose_seed, clean_mask
from dyedrop_worker.reconstruction.sfm import undistort_mask


def test_mask_cleanup_fills_holes_and_drops_unrelated_components():
    mask = np.zeros((64, 64), dtype=bool)
    mask[15:45, 15:45] = True
    mask[25:30, 25:30] = False
    mask[2, 2] = True
    clean = clean_mask(mask)
    assert clean[27, 27] and clean[13, 20]
    assert not clean[2, 2]


def test_component_merges_and_exterior_background_are_preserved():
    from dyedrop_worker.reconstruction.masks import components

    mask = np.zeros((80, 100), dtype=bool)
    mask[10:50, 10:25] = True
    mask[10:50, 50:65] = True
    mask[45:55, 10:65] = True
    labels = components(mask)
    assert labels[15, 15] == labels[15, 55] != 0
    clean = clean_mask(mask)
    assert clean[30, 15] and not clean[30, 38]  # Open bay is not a hole.
    assert not clean_mask(np.zeros((20, 20), dtype=bool)).any()


def test_quaternion_camera_rotation_is_orthonormal_and_uses_colmap_wxyz():
    from dyedrop_worker.reconstruction.sfm import quaternion_rotation

    rotation = quaternion_rotation(np.array([1.0, 0, 1.0, 0]))
    assert np.allclose(rotation @ [1, 0, 0], [0, 0, -1])
    assert np.allclose(rotation @ rotation.T, np.eye(3))
    assert np.linalg.det(rotation) == pytest.approx(1)


def test_seed_selection_rejects_bounded_background_and_prefers_whole_product():
    masks = np.zeros((3, 80, 100), dtype=bool)
    masks[0, 5:75, 5:95] = True
    masks[1, 30:50, 40:60] = True
    masks[2, 20:60, 25:75] = True
    assert choose_seed(masks, np.array([0.99, 0.9, 0.95])) == 2
    with pytest.raises(StageError, match="E_MASK_FAILED"):
        choose_seed(masks[:1], np.array([0.99]))


def test_detected_mat_markers_exclude_a_high_confidence_paper_mask():
    masks = np.zeros((2, 80, 100), dtype=bool)
    masks[0, 15:65, 15:85] = True
    masks[1, 30:50, 40:60] = True
    markers = np.zeros((80, 100), dtype=bool)
    markers[20:25, 20:25] = True
    assert choose_seed(masks, np.array([0.99, 0.9]), forbidden=markers) == 1


def test_sparse_classification_rejects_low_parallax_far_points():
    from dyedrop_worker.reconstruction.sfm import classify_points

    images, masks = {}, {}
    for i, center in enumerate([[1, 0, -3], [-1, 0, -3], [0, 1, -3]]):
        view = np.eye(4)
        view[:3, 3] = -np.array(center)
        images[i] = {"view": view, "name": str(i), "xy": np.array([[2.0, 2.0]])}
        masks[str(i)] = np.ones((5, 5), dtype=bool)
    points = {
        i: {
            "xyz": point,
            "rgb": [128, 128, 128],
            "error": 0.1,
            "track": np.array([[0, 0], [1, 0], [2, 0]]),
        }
        for i, point in enumerate([[0, 0, 0], [0, 0, 1000]])
    }
    product, _, _ = classify_points({"images": images, "points": points}, masks)
    assert product.tolist() == [[0, 0, 0]]


def test_capture_preserves_unowned_output_directories(tmp_path: Path):
    video = tmp_path / "capture.mp4"
    video.write_bytes(b"not a video")
    output = tmp_path / "existing"
    output.mkdir()
    important = output / "keep.txt"
    important.write_text("keep me")
    with pytest.raises(ValueError, match="owned reconstruction"):
        process_capture(CaptureOptions(video, output, tmp_path / "models", PROFILES["draft"]))
    assert important.read_text() == "keep me"


def test_metric_mat_alignment_rejects_outliers_and_wrong_layout():
    target = np.concatenate(list(marker_layout().values()))
    from dyedrop_worker.reconstruction.sfm import quaternion_rotation

    rotation = quaternion_rotation(np.array([0.8, 0.2, -0.4, 0.3]))
    source = (target @ rotation.T + [1, 2, 3]) * 4
    source[-4:] += 10
    result = align_corners(source, target)
    assert result["corners"] == 60
    assert result["metres_per_sfm_unit"] == pytest.approx(0.25)
    assert result["rms_metres"] < 1e-10
    rng = np.random.default_rng(42)
    with pytest.raises(ValueError, match="inconsistent"):
        align_corners(source, rng.uniform(-1, 1, target.shape))


def test_mask_undistortion_preserves_pixel_coordinates_without_radial_distortion():
    mask = np.zeros((20, 30), dtype=bool)
    mask[3:9, 5:16] = True
    source = {"params": [40, 15, 10, 0]}
    target = {"params": [40, 40, 15, 10], "width": 30, "height": 20}
    assert np.array_equal(undistort_mask(mask, source, target), mask)


def test_unexpected_stage_failure_is_persisted_and_cleared_on_retry(tmp_path, monkeypatch):
    import dyedrop_worker.reconstruction.capture as capture

    video = tmp_path / "capture.mp4"
    video.write_bytes(b"fixture")
    options = CaptureOptions(
        video, tmp_path / "run", tmp_path / "models", PROFILES["draft"], until="ingest"
    )

    def fail(*args, **kwargs):
        raise TypeError("diagnostic failure")

    monkeypatch.setattr(capture, "run_stages", fail)
    with pytest.raises(TypeError):
        process_capture(options)
    assert read_json(options.out / "scene_meta.json")["status"] == "failed"
    assert read_json(options.out / "failure.json")["code"] == "E_INTERNAL"
    monkeypatch.setattr(capture, "run_stages", lambda *args, **kwargs: [])
    assert process_capture(options)["status"] == "diagnostic_partial"
    assert not (options.out / "failure.json").exists()


def test_capture_cli_reports_coverage_and_scale_only_for_current_stages(
    tmp_path, monkeypatch, capsys
):
    import json

    import dyedrop_worker.reconstruction.capture as capture
    from dyedrop_worker.cli import main
    from dyedrop_worker.reconstruction.files import write_json

    video = tmp_path / "capture.mov"
    video.write_bytes(b"fixture")
    output = tmp_path / "run"

    def normalize(ctx):
        result = {
            "coverage": {"warnings": ["W_COVERAGE_BACK"]},
            "capture_mat": None,
            "normalized_radius_metres": None,
        }
        write_json(ctx.stage_dir("normalize") / "scene.json", result)
        return result

    def cleanup(_ctx):
        raise StageError("E_TRAIN_DIVERGED", "Held-out interior PSNR 12.12 dB")

    def stages(options, _source_hash):
        definitions = [capture.CaptureStage("ingest", "Ingest", {}, lambda _ctx: {})]
        if options.until in {"normalize", "cleanup"}:
            definitions.append(capture.CaptureStage("normalize", "Normalize", {}, normalize))
        if options.until == "cleanup":
            definitions.append(capture.CaptureStage("cleanup", "Cleanup", {}, cleanup))
        return definitions

    monkeypatch.setattr(capture, "_stages", stages)
    args = ["process", "--video", str(video), "--out", str(output), "--until"]
    assert main([*args, "normalize"]) == 0
    output_text = capsys.readouterr().out
    report = json.loads(output_text[output_text.index("{\n") :])
    assert report == read_json(output / "scene_meta.json")
    assert report["warnings"] == ["W_COVERAGE_BACK", "W_MAT_SCALE_UNAVAILABLE"]
    assert [item["guide"] for item in report["warning_details"]] == ["coverage", "mat"]
    assert report["normalized_radius_metres"] is None

    assert main([*args, "cleanup"]) == 1
    failure = json.loads(capsys.readouterr().err)
    assert failure == read_json(output / "failure.json")
    assert "full circle" in failure["message"]
    failed_report = read_json(output / "scene_meta.json")
    assert failed_report["status"] == "failed" and failed_report["error_code"] == failure["code"]
    assert failed_report["stages"]["normalize"]["skipped"] is True
    assert failed_report["warning_details"] == report["warning_details"]

    video.write_bytes(b"new fixture")
    assert main([*args, "ingest"]) == 0
    report = json.loads(capsys.readouterr().out)
    assert report["warnings"] == report["warning_details"] == []
    assert "coverage" not in report and "capture_mat" not in report
    assert (output / "normalize/scene.json").is_file()


def test_shininess_warning_is_separate_from_quality_failure():
    from dyedrop_worker.reconstruction.quality import surface_quality

    assert surface_quality(0.042)["warnings"] == []
    assert surface_quality(0.0586)["warnings"] == ["W_SHINY"]
    with pytest.raises(ValueError):
        surface_quality(float("nan"))


def test_product_relief_rejects_flat_ground_patch_and_accepts_3d_object():
    from dyedrop_worker.reconstruction.geometry import has_product_relief, plane_noise_sigma

    rng = np.random.default_rng(7)
    cameras = np.array([[2.0, 2.0, 0.0], [-2.0, 2.0, 0.0], [0.0, 2.0, 2.0], [0.0, 2.0, -2.0]])
    normal, offset = np.array([0.0, 1.0, 0.0]), 0.0
    plane = np.c_[rng.uniform(-1, 1, 200), rng.normal(0, 0.005, 200), rng.uniform(-1, 1, 200)]
    sigma = plane_noise_sigma(plane, normal, offset)
    flat_tile = np.c_[
        rng.uniform(-0.3, 0.3, 60), rng.normal(0, 0.005, 60), rng.uniform(-0.3, 0.3, 60)
    ]
    assert not has_product_relief(flat_tile, cameras, normal, offset, sigma)
    shoe = np.c_[
        rng.uniform(-0.2, 0.2, 60), rng.uniform(0.02, 0.25, 60), rng.uniform(-0.1, 0.1, 60)
    ]
    assert has_product_relief(shoe, cameras, normal, offset, sigma)


def test_plane_noise_sigma_uses_fit_plane_inliers_under_background_clutter():
    from dyedrop_worker.reconstruction.geometry import (
        fit_plane_inliers,
        has_product_relief,
        plane_noise_sigma,
    )

    rng = np.random.default_rng(23)
    cameras = np.array([[2.0, 2.0, 0.0], [-2.0, 2.0, 0.0], [0.0, 2.0, 2.0], [0.0, 2.0, -2.0]])
    # Ground plane is 42% of background points (>30% RANSAC requirement), while 58% are off-plane
    # wall/clutter points that would blow up a naive all-points MAD.
    ground = np.c_[
        rng.uniform(-1.5, 1.5, 170), rng.normal(0.0, 0.004, 170), rng.uniform(-1.5, 1.5, 170)
    ]
    wall_clutter = np.c_[
        rng.uniform(-1.5, 1.5, 230), rng.uniform(0.35, 1.8, 230), rng.uniform(1.2, 1.6, 230)
    ]
    mixed_background = np.vstack([ground, wall_clutter])
    normal, offset, inliers = fit_plane_inliers(mixed_background, cameras)
    sigma_inliers = plane_noise_sigma(mixed_background, normal, offset, inliers=inliers)
    sigma_auto = plane_noise_sigma(mixed_background, normal, offset)
    naive_all = float(np.median(np.abs(mixed_background @ normal + offset)) * 1.4826)
    assert sigma_inliers < 0.015
    assert sigma_auto < 0.015
    assert naive_all > 20.0 * sigma_inliers
    shoe = np.c_[
        rng.uniform(-0.2, 0.2, 60), rng.uniform(0.06, 0.25, 60), rng.uniform(-0.1, 0.1, 60)
    ]
    assert not has_product_relief(shoe, cameras, normal, offset, naive_all)
    assert has_product_relief(shoe, cameras, normal, offset, sigma_inliers)


def test_above_plane_mask_filter_rejects_floor_bleed_and_accepts_product():
    from dyedrop_worker.reconstruction.segmentation import is_above_plane_mask

    above = np.array([[x, 25.0] for x in range(30, 50, 2)], dtype=np.float32)
    plane = np.array([[x, y] for x in range(10, 90, 8) for y in range(45, 85, 8)], dtype=np.float32)
    floor_tile = np.zeros((100, 100), dtype=bool)
    floor_tile[45:80, 20:70] = True
    assert not is_above_plane_mask(floor_tile, above, plane)

    bleeding = floor_tile.copy()
    bleeding[18:45, 25:55] = True
    assert not is_above_plane_mask(bleeding, above, plane)

    clean_product = np.zeros((100, 100), dtype=bool)
    clean_product[18:35, 25:55] = True
    assert is_above_plane_mask(clean_product, above, plane)


def test_above_plane_discovery_recovers_off_center_product_and_rejects_empty_or_multi_object():
    from dyedrop_worker.reconstruction.geometry import plane_noise_sigma
    from dyedrop_worker.reconstruction.sfm import (
        discover_above_plane_product,
        frame_3d_projections,
    )

    rng = np.random.default_rng(19)
    cameras_meta = {1: {"model": "SIMPLE_RADIAL", "width": 800, "height": 1000, "params": []}}
    centers = np.array([[1.5, 2.5, 3.0], [-1.5, 2.5, 3.0], [1.5, 2.5, -3.0], [-1.5, 2.5, -3.0]])
    images = {}
    for idx, center in enumerate(centers):
        view = np.eye(4)
        view[:3, 3] = -center
        images[idx] = {"name": f"{idx:06d}.jpg", "camera": 1, "view": view, "xy": []}

    def build_model(point_sets: list[tuple[np.ndarray, tuple[float, float]]]) -> dict:
        pts = {}
        per_img: dict[int, list[list[float]]] = {i: [] for i in images}
        pid = 0
        for coords, (ux, uy) in point_sets:
            for xyz in coords:
                track = []
                for img_id in images:
                    obs_idx = len(per_img[img_id])
                    per_img[img_id].append([ux + rng.uniform(-15, 15), uy + rng.uniform(-15, 15)])
                    track.append([img_id, obs_idx])
                pts[pid] = {
                    "xyz": xyz.tolist(),
                    "rgb": [90, 90, 90],
                    "error": 0.3,
                    "track": np.array(track),
                }
                pid += 1
        cloned = {
            i: {**img, "xy": np.array(per_img[i], dtype=np.float64)} for i, img in images.items()
        }
        return {"cameras": cameras_meta, "images": cloned, "points": pts}

    normal, offset = np.array([0.0, 1.0, 0.0]), 0.0
    floor = np.c_[rng.uniform(-1.5, 1.5, 80), rng.normal(0, 0.004, 80), rng.uniform(-1.5, 1.5, 80)]
    sigma = plane_noise_sigma(floor, normal, offset)

    with pytest.raises(StageError, match="E_MASK_FAILED"):
        discover_above_plane_product(
            build_model([(floor, (400.0, 550.0))]), centers, normal, offset, sigma
        )

    off_center_shoe = np.c_[
        rng.uniform(-0.18, 0.18, 45),
        rng.uniform(0.08, 0.32, 45),
        rng.uniform(0.35, 0.65, 45),
    ]
    single_model = build_model([(floor, (400.0, 600.0)), (off_center_shoe, (410.0, 260.0))])
    product_ids, plane_ids, anchor_xyz = discover_above_plane_product(
        single_model, centers, normal, offset, sigma
    )
    assert len(product_ids) == 45 and len(plane_ids) >= 70
    assert float(anchor_xyz[:, 1].min()) >= 0.08
    above_xy, plane_xy = frame_3d_projections(single_model, "000000.jpg", product_ids, plane_ids)
    assert len(above_xy) == 45 and len(plane_xy) == len(plane_ids)

    second_shoe = off_center_shoe + np.array([1.1, 0.0, 0.0])
    multi_model = build_model(
        [
            (floor, (400.0, 600.0)),
            (off_center_shoe, (260.0, 260.0)),
            (second_shoe, (560.0, 260.0)),
        ]
    )
    with pytest.raises(StageError, match="Multiple disconnected"):
        discover_above_plane_product(multi_model, centers, normal, offset, sigma)

    # S2: reject non-compact background walls and peripheral outside-orbit clutter even when
    # they accumulate more observations than the central product.
    sprawling_wall = np.c_[
        np.linspace(-2.9, 2.9, 120),
        0.35 + rng.normal(0, 0.02, 120),
        np.full(120, -1.2) + rng.normal(0, 0.02, 120),
    ]
    peripheral_prop = np.c_[
        rng.uniform(3.4, 3.8, 80),
        rng.uniform(0.10, 0.40, 80),
        rng.uniform(-0.2, 0.2, 80),
    ]
    cluttered_model = build_model(
        [
            (floor, (400.0, 600.0)),
            (off_center_shoe, (410.0, 260.0)),
            (sprawling_wall, (390.0, 240.0)),
            (peripheral_prop, (520.0, 260.0)),
        ]
    )
    picked_ids, _, picked_xyz = discover_above_plane_product(
        cluttered_model, centers, normal, offset, sigma
    )
    assert len(picked_ids) == 45
    assert float(np.median(picked_xyz[:, 2])) > 0.3

    clutter_only_model = build_model(
        [
            (floor, (400.0, 600.0)),
            (sprawling_wall, (390.0, 240.0)),
            (peripheral_prop, (520.0, 260.0)),
        ]
    )
    with pytest.raises(StageError, match="No above-ground 3D product"):
        discover_above_plane_product(clutter_only_model, centers, normal, offset, sigma)


def test_preflight_stages_skip_when_model_checkpoint_arrives_later(tmp_path, monkeypatch):
    import dyedrop_worker.reconstruction.capture as capture
    from dyedrop_worker.reconstruction.files import write_json

    video = tmp_path / "capture.mp4"
    video.write_bytes(b"fixture-video")
    models = tmp_path / "models"
    output = tmp_path / "run"
    calls: list[str] = []

    def stub(name: str):
        def action(ctx):
            calls.append(name)
            data = {"indices": [0, 10], "scores": [2.0, 3.0]} if name == "frames" else {"ok": True}
            write_json(ctx.stage_dir(name) / "selection.json", data)
            return data

        return action

    monkeypatch.setattr(
        "dyedrop_worker.reconstruction.frames.ingest",
        lambda _v, d: stub("ingest")(type("C", (), {"stage_dir": lambda _, __: d})()),
    )
    monkeypatch.setattr(
        "dyedrop_worker.reconstruction.frames.extract_frames",
        lambda _v, d, _p: stub("frames")(type("C", (), {"stage_dir": lambda _, __: d})()),
    )
    monkeypatch.setattr(
        "dyedrop_worker.reconstruction.segmentation.segment",
        lambda _i, d, *_a, **_kw: stub("masks")(type("C", (), {"stage_dir": lambda _, __: d})()),
    )

    preflight = capture.process_capture(
        CaptureOptions(video, output, models, PROFILES["draft"], until="frames")
    )
    assert preflight["status"] == "diagnostic_partial"
    assert calls == ["ingest", "frames"]

    models.mkdir()
    checkpoint = models / "sam2.1_hiera_large.pt"
    checkpoint.write_bytes(b"sam-weights-v1")
    resumed = capture.process_capture(
        CaptureOptions(video, output, models, PROFILES["draft"], until="masks")
    )
    assert calls == ["ingest", "frames", "masks"]
    assert resumed["stages"]["ingest"]["skipped"] is True
    assert resumed["stages"]["frames"]["skipped"] is True
    assert resumed["stages"]["masks"]["skipped"] is False

    checkpoint.write_bytes(b"sam-weights-v2")
    rechecked = capture.process_capture(
        CaptureOptions(video, output, models, PROFILES["draft"], until="masks")
    )
    assert calls == ["ingest", "frames", "masks", "masks"]
    assert rechecked["stages"]["ingest"]["skipped"] is True
    assert rechecked["stages"]["frames"]["skipped"] is True
    assert rechecked["stages"]["masks"]["skipped"] is False
