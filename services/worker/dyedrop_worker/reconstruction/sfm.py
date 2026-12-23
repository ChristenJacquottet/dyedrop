"""COLMAP's separate CLI boundary and its documented text interchange format."""

from __future__ import annotations

import math
import subprocess
from collections import deque
from itertools import product
from pathlib import Path

import numpy as np
from PIL import Image

from ..errors import StageError
from .files import command, write_json
from .geometry import (
    coverage,
    fit_plane_inliers,
    has_product_relief,
    normalization,
    plane_noise_sigma,
    product_inliers,
    transform_points,
)


def quaternion_rotation(quaternion: np.ndarray) -> np.ndarray:
    w, x, y, z = quaternion / np.linalg.norm(quaternion)
    return np.array(
        [
            [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)],
            [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)],
            [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)],
        ]
    )


def read_model(directory: Path) -> dict:
    cameras = {}
    for line in (directory / "cameras.txt").read_text().splitlines():
        if not line or line.startswith("#"):
            continue
        fields = line.split()
        cameras[int(fields[0])] = {
            "model": fields[1],
            "width": int(fields[2]),
            "height": int(fields[3]),
            "params": list(map(float, fields[4:])),
        }
    images = {}
    lines = iter((directory / "images.txt").read_text().splitlines())
    for line in lines:
        if not line or line.startswith("#"):
            continue
        fields = line.split(maxsplit=9)
        quaternion = np.array(list(map(float, fields[1:5])))
        pose = np.eye(4)
        pose[:3, :3] = quaternion_rotation(quaternion)
        pose[:3, 3] = list(map(float, fields[5:8]))
        observations = next(lines).split()
        xy = np.array(list(map(float, observations)), dtype=np.float64).reshape(-1, 3)
        images[int(fields[0])] = {
            "name": fields[9],
            "camera": int(fields[8]),
            "view": pose,
            "xy": xy[:, :2],
        }
    points = {}
    for line in (directory / "points3D.txt").read_text().splitlines():
        if not line or line.startswith("#"):
            continue
        values = line.split()
        points[int(values[0])] = {
            "xyz": list(map(float, values[1:4])),
            "rgb": list(map(int, values[4:7])),
            "error": float(values[7]),
            "track": np.array(list(map(int, values[8:]))).reshape(-1, 2),
        }
    if not images or not points:
        raise StageError("E_SFM_LOW_REGISTRATION", "No registered model")
    return {"cameras": cameras, "images": images, "points": points}


def _text_model(model: Path) -> dict:
    text = model / "text"
    text.mkdir(exist_ok=True)
    command(
        [
            "colmap",
            "model_converter",
            "--input_path",
            str(model),
            "--output_path",
            str(text),
            "--output_type",
            "TXT",
        ],
        log=text / "convert.log",
    )
    return read_model(text)


def reconstruct(images: Path, directory: Path) -> dict:
    try:
        return _reconstruct(images, directory)
    except (RuntimeError, subprocess.TimeoutExpired) as error:
        raise StageError("E_SFM_LOW_REGISTRATION", f"Camera recovery failed: {error}") from error


def _reconstruct(images: Path, directory: Path) -> dict:
    database = directory / "database.db"
    command(
        [
            "colmap",
            "feature_extractor",
            "--database_path",
            str(database),
            "--image_path",
            str(images),
            "--ImageReader.single_camera",
            "1",
            "--ImageReader.camera_model",
            "SIMPLE_RADIAL",
            "--FeatureExtraction.use_gpu",
            "0",
            "--FeatureExtraction.num_threads",
            "8",
        ],
        timeout=1800,
        log=directory / "features.log",
    )
    count = len(list(images.glob("*.jpg")))
    matcher = "exhaustive_matcher" if count <= 150 else "sequential_matcher"
    args = [
        "colmap",
        matcher,
        "--database_path",
        str(database),
        "--FeatureMatching.use_gpu",
        "0",
        "--FeatureMatching.num_threads",
        "8",
    ]
    if count > 150:
        args += ["--SequentialMatching.overlap", "15", "--SequentialMatching.loop_detection", "0"]
    command(args, timeout=3600, log=directory / "matching.log")
    if count > 150:
        # Match across the orbit seam without an unreviewed vocabulary-tree model.
        names = sorted(path.name for path in images.glob("*.jpg"))
        pairs = directory / "loop-pairs.txt"
        pairs.write_text(
            "".join(f"{left} {right}\n" for left in names[:15] for right in names[-15:]),
            encoding="utf-8",
        )
        command(
            [
                "colmap",
                "matches_importer",
                "--database_path",
                str(database),
                "--match_list_path",
                str(pairs),
                "--match_type",
                "pairs",
                "--FeatureMatching.use_gpu",
                "0",
                "--FeatureMatching.num_threads",
                "8",
            ],
            timeout=1800,
            log=directory / "loop-matching.log",
        )
    candidates: list[tuple[Path, dict]] = []
    used = "global_mapper"
    for mapper in ["global_mapper", "mapper"]:
        output = directory / mapper
        output.mkdir(exist_ok=True)
        try:
            command(
                [
                    "colmap",
                    mapper,
                    "--database_path",
                    str(database),
                    "--image_path",
                    str(images),
                    "--output_path",
                    str(output),
                ],
                timeout=3600,
                log=directory / f"{mapper}.log",
            )
            attempt_candidates = [
                (path, _text_model(path))
                for path in sorted(output.iterdir())
                if path.is_dir() and (path / "images.bin").is_file()
            ]
        except (RuntimeError, subprocess.TimeoutExpired):
            continue
        # Preserve the best successful attempt if a later fallback fails.
        attempt_candidates.sort(key=lambda pair: len(pair[1]["images"]), reverse=True)
        if attempt_candidates and (
            not candidates
            or len(attempt_candidates[0][1]["images"]) > len(candidates[0][1]["images"])
        ):
            candidates = attempt_candidates
            used = mapper
        if candidates and len(candidates[0][1]["images"]) >= 0.8 * count:
            break
    if len([model for _, model in candidates if len(model["images"]) >= count * 0.25]) >= 2:
        raise StageError("E_SFM_DISCONNECTED", "Multiple large components")
    if not candidates or len(candidates[0][1]["images"]) < count * 0.8:
        raise StageError("E_SFM_LOW_REGISTRATION", "Largest component is below 80%")
    chosen, model = candidates[0]
    error = float(np.mean([point["error"] for point in model["points"].values()]))
    if error > 1.5:
        raise StageError("E_SFM_LOW_REGISTRATION", f"Reprojection error {error:.3f} px")
    undistorted = directory / "undistorted"
    undistorted.mkdir(exist_ok=True)
    command(
        [
            "colmap",
            "image_undistorter",
            "--image_path",
            str(images),
            "--input_path",
            str(chosen),
            "--output_path",
            str(undistorted),
            "--output_type",
            "COLMAP",
            "--max_image_size",
            "-1",
        ],
        timeout=1800,
        log=directory / "undistort.log",
    )
    # COLMAP writes sparse model files directly under this directory.
    _text_model(undistorted / "sparse")
    report = {
        "registered_fraction": len(model["images"]) / count,
        "registered": len(model["images"]),
        "mean_reprojection_error_px": error,
        "mapper": used,
        "source_model": str(chosen.relative_to(directory)),
    }
    write_json(directory / "report.json", report)
    return report


def classify_points(model: dict, mask_images: dict) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    product, background, colors = [], [], []
    centers = {
        identifier: np.linalg.inv(image["view"])[:3, 3]
        for identifier, image in model["images"].items()
    }
    for point in model["points"].values():
        if point["error"] > 1.5 or len(point["track"]) < 3:
            continue
        hits = []
        observed_centers = []
        for image_id, index in point["track"]:
            image = model["images"][int(image_id)]
            xy = np.floor(image["xy"][index]).astype(int)
            mask = mask_images[image["name"]]
            if 0 <= xy[0] < mask.shape[1] and 0 <= xy[1] < mask.shape[0]:
                hits.append(bool(mask[xy[1], xy[0]]))
                observed_centers.append(centers[int(image_id)])
        if len(hits) < 3:
            continue
        rays = np.array(point["xyz"]) - np.array(observed_centers)
        rays /= np.linalg.norm(rays, axis=1)[:, None].clip(1e-12)
        if (rays @ rays.T).min() > np.cos(np.radians(2)):
            continue
        if np.mean(hits) >= 0.7:
            product.append(point["xyz"])
            colors.append(point["rgb"])
        elif np.mean(hits) < 0.2:
            background.append(point["xyz"])
    return np.array(product), np.array(background), np.array(colors)


def connected_product_points(
    model: dict, points: np.ndarray, normal: np.ndarray, offset: float
) -> set[int]:
    """Admit missed parts only through a sparse component anchored in the product.

    Proximity to the center alone also admits unrelated nearby clutter. An edge
    spans at most 15% of the bootstrap radius; retain the original total extent
    and above-plane limits. Touching objects still require capture/prompt review.
    """
    center = np.median(points, axis=0)
    radius = float(np.quantile(np.linalg.norm(points - center, axis=1), 0.99))
    link = radius * 0.15
    if not np.isfinite(link) or link <= 0:
        return set()
    candidates = {
        identifier: np.asarray(point["xyz"])
        for identifier, point in model["points"].items()
        if point["error"] <= 1.5
        and len(point["track"]) >= 3
        and np.asarray(point["xyz"]) @ normal + offset >= radius * 0.02
        and np.linalg.norm(np.asarray(point["xyz"]) - center) <= radius * 1.5
    }
    anchors = {tuple(point) for point in points}
    connected = {identifier for identifier, xyz in candidates.items() if tuple(xyz) in anchors}
    cells: dict[tuple, list[int]] = {}
    for identifier, xyz in candidates.items():
        cells.setdefault(tuple(np.floor(xyz / link).astype(int)), []).append(identifier)
    pending = deque(connected)
    neighbors = list(product([-1, 0, 1], repeat=3))
    while pending:
        identifier = pending.popleft()
        xyz = candidates[identifier]
        cell = np.floor(xyz / link).astype(int)
        for delta in neighbors:
            for other in cells.get(tuple(cell + delta), []):
                if other not in connected and np.linalg.norm(candidates[other] - xyz) <= link:
                    connected.add(other)
                    pending.append(other)
    return connected


def geometry_prompts(
    model: dict,
    mask_images: dict,
    points: np.ndarray,
    normal: np.ndarray,
    offset: float,
    seed_name: str,
    *,
    eligible: set[int] | None = None,
) -> np.ndarray:
    """Find missed nearby above-table observations, without ground-truth labels."""
    if eligible is None:
        eligible = connected_product_points(model, points, normal, offset)
    image_id, image = next(
        (identifier, image)
        for identifier, image in model["images"].items()
        if image["name"] == seed_name
    )
    mask = mask_images[seed_name]
    candidates = []
    for identifier, point in model["points"].items():
        if identifier not in eligible:
            continue
        for observed_id, index in point["track"]:
            if observed_id != image_id:
                continue
            x, y = image["xy"][index]
            u, v = int(np.floor(x)), int(np.floor(y))
            if 3 <= u < mask.shape[1] - 3 and 3 <= v < mask.shape[0] - 3:
                candidates.append([x - 0.5, y - 0.5])
    if not candidates:
        return np.empty((0, 2), dtype=np.float32)
    coordinates = np.array(candidates)
    first = np.argmin(np.linalg.norm(coordinates - coordinates.mean(axis=0), axis=1))
    selected = [coordinates[first]]
    while len(selected) < 8:
        distances = np.linalg.norm(coordinates[:, None] - np.array(selected)[None], axis=-1).min(
            axis=1
        )
        if distances.max() < 20:
            break
        selected.append(coordinates[distances.argmax()])
    return np.array(selected, dtype=np.float32)


def valid_sparse_points(model: dict) -> dict[int, dict]:
    """Keep low-error multi-view triangulations with at least two degrees of parallax."""
    centers = {
        identifier: np.linalg.inv(image["view"])[:3, 3]
        for identifier, image in model["images"].items()
    }
    accepted: dict[int, dict] = {}
    for identifier, point in model["points"].items():
        if point["error"] > 1.5 or len(point["track"]) < 3:
            continue
        observed_centers = [
            centers[int(image_id)] for image_id, _ in point["track"] if int(image_id) in centers
        ]
        if len(observed_centers) < 3:
            continue
        rays = np.asarray(point["xyz"]) - np.asarray(observed_centers)
        rays /= np.linalg.norm(rays, axis=1)[:, None].clip(1e-12)
        if (rays @ rays.T).min() > np.cos(np.radians(2)):
            continue
        accepted[identifier] = point
    return accepted


def _image_dimensions(model: dict, image: dict, mask_images: dict | None) -> tuple[int, int]:
    cameras = model.get("cameras", {})
    if "camera" in image and image["camera"] in cameras:
        cam = cameras[image["camera"]]
        return int(cam["width"]), int(cam["height"])
    if mask_images is not None and image["name"] in mask_images:
        mask = mask_images[image["name"]]
        return int(mask.shape[1]), int(mask.shape[0])
    raise ValueError(f"Missing image dimensions for {image['name']}")


def discover_above_plane_product(
    model: dict,
    centers: np.ndarray,
    normal: np.ndarray,
    offset: float,
    plane_sigma: float,
    *,
    mask_images: dict | None = None,
) -> tuple[set[int], set[int], np.ndarray]:
    """Locate a single framed 3D product above the ground plane without bootstrap masks."""
    valid = valid_sparse_points(model)
    if len(valid) < 20:
        raise StageError("E_MASK_FAILED", "Not enough valid 3D sparse points to locate product")
    norm = float(np.linalg.norm(normal))
    unit_normal, unit_offset = normal / norm, float(offset / norm)
    all_xyz = np.array([point["xyz"] for point in valid.values()])
    orbit_radius = float(np.median(np.linalg.norm(centers - np.median(all_xyz, axis=0), axis=1)))
    flat_centers = centers - (centers @ unit_normal + unit_offset)[:, None] * unit_normal
    orbit_center_flat = np.mean(flat_centers, axis=0)
    flat_all = all_xyz - (all_xyz @ unit_normal + unit_offset)[:, None] * unit_normal
    scene_center_flat = np.median(flat_all, axis=0)
    # Determine camera azimuth coverage around the orbit center so partial arcs use an
    # appropriate centrality margin without admitting peripheral walls or background props.
    ref_axis = np.eye(3)[int(np.argmin(np.abs(unit_normal)))]
    u_axis = np.cross(unit_normal, ref_axis)
    u_axis /= max(float(np.linalg.norm(u_axis)), 1e-12)
    v_axis = np.cross(unit_normal, u_axis)
    cam_rel = flat_centers - orbit_center_flat
    cam_angles = np.sort(np.mod(np.arctan2(cam_rel @ u_axis, cam_rel @ v_axis), 2 * np.pi))
    cam_gaps = (
        np.diff(np.r_[cam_angles, cam_angles[0] + 2 * np.pi])
        if len(cam_angles)
        else np.array([2 * np.pi])
    )
    azimuth_span_deg = float(np.degrees(2 * np.pi - cam_gaps.max()))
    flat_orbit_radius = max(
        float(np.median(np.linalg.norm(cam_rel, axis=1))),
        0.5 * orbit_radius,
    )
    max_compact_radius = 0.55 * orbit_radius
    max_orbit_offset = (0.75 if azimuth_span_deg >= 180.0 else 0.95) * flat_orbit_radius
    max_scene_offset = 0.85 * orbit_radius
    min_height = max(0.015 * orbit_radius, 4.5 * plane_sigma)
    plane_band = max(2.5 * plane_sigma, 0.004 * orbit_radius)
    plane_ids: set[int] = set()
    above_candidates: dict[int, np.ndarray] = {}
    above_obs_counts: dict[int, int] = {}
    for identifier, point in valid.items():
        xyz = np.asarray(point["xyz"])
        height = float(xyz @ unit_normal + unit_offset)
        if abs(height) <= plane_band:
            plane_ids.add(identifier)
            continue
        if not (min_height <= height <= 0.8 * orbit_radius):
            continue
        framed = 0
        for image_id, index in point["track"]:
            image = model["images"][int(image_id)]
            width, height_px = _image_dimensions(model, image, mask_images)
            x, y = image["xy"][index]
            if 0.10 * width <= x <= 0.90 * width and 0.08 * height_px <= y <= 0.92 * height_px:
                framed += 1
        if framed >= max(3, math.ceil(0.7 * len(point["track"]))):
            above_candidates[identifier] = xyz
            above_obs_counts[identifier] = framed
    link = max(0.08 * orbit_radius, 1e-6)
    cells: dict[tuple, list[int]] = {}
    for identifier, xyz in above_candidates.items():
        cells.setdefault(tuple(np.floor(xyz / link).astype(int)), []).append(identifier)
    visited: set[int] = set()
    qualifying: list[tuple[int, set[int], np.ndarray]] = []
    neighbors = list(product([-1, 0, 1], repeat=3))
    for start in above_candidates:
        if start in visited:
            continue
        component = {start}
        pending = deque([start])
        visited.add(start)
        while pending:
            current = pending.popleft()
            xyz = above_candidates[current]
            cell = np.floor(xyz / link).astype(int)
            for delta in neighbors:
                for other in cells.get(tuple(cell + delta), []):
                    if (
                        other not in visited
                        and np.linalg.norm(above_candidates[other] - xyz) <= link
                    ):
                        visited.add(other)
                        component.add(other)
                        pending.append(other)
        if len(component) < 20:
            continue
        comp_xyz = np.array([above_candidates[pid] for pid in component])
        flat_comp = comp_xyz - (comp_xyz @ unit_normal + unit_offset)[:, None] * unit_normal
        comp_center_flat = np.median(flat_comp, axis=0)
        comp_radius = float(np.quantile(np.linalg.norm(flat_comp - comp_center_flat, axis=1), 0.95))
        if comp_radius > max_compact_radius:
            continue
        orbit_offset = float(np.linalg.norm(comp_center_flat - orbit_center_flat))
        scene_offset = float(np.linalg.norm(comp_center_flat - scene_center_flat))
        if orbit_offset > max_orbit_offset or scene_offset > max_scene_offset:
            continue
        if has_product_relief(comp_xyz, centers, unit_normal, unit_offset, plane_sigma):
            obs_total = sum(above_obs_counts[pid] for pid in component)
            qualifying.append((obs_total, component, comp_xyz))
    qualifying.sort(key=lambda item: (item[0], len(item[1])), reverse=True)
    if not qualifying:
        raise StageError("E_MASK_FAILED", "No above-ground 3D product found in recovered scene")
    if len(qualifying) >= 2:
        _, ids0, xyz0 = qualifying[0]
        _, ids1, xyz1 = qualifying[1]
        if len(ids1) >= max(30, int(0.5 * len(ids0))):
            flat0 = xyz0 - (xyz0 @ unit_normal)[:, None] * unit_normal
            flat1 = xyz1 - (xyz1 @ unit_normal)[:, None] * unit_normal
            c0, c1 = np.median(flat0, axis=0), np.median(flat1, axis=0)
            r0 = float(np.quantile(np.linalg.norm(flat0 - c0, axis=1), 0.95))
            r1 = float(np.quantile(np.linalg.norm(flat1 - c1, axis=1), 0.95))
            if float(np.linalg.norm(c1 - c0)) > r0 + r1:
                raise StageError(
                    "E_MASK_FAILED", "Multiple disconnected 3D objects found; film one product"
                )
    _, product_ids, anchor_xyz = qualifying[0]
    return product_ids, plane_ids, anchor_xyz


def frame_3d_projections(
    model: dict,
    image_name: str,
    product_ids: set[int],
    plane_ids: set[int],
    *,
    mask_images: dict | None = None,
) -> tuple[np.ndarray, np.ndarray]:
    image_id, image = next(
        (identifier, item)
        for identifier, item in model["images"].items()
        if item["name"] == image_name
    )
    width, height = _image_dimensions(model, image, mask_images)
    above: list[list[float]] = []
    plane: list[list[float]] = []
    for identifier, point in model["points"].items():
        if identifier not in product_ids and identifier not in plane_ids:
            continue
        for observed_id, index in point["track"]:
            if int(observed_id) != image_id:
                continue
            x, y = image["xy"][index]
            if 3 <= x < width - 3 and 3 <= y < height - 3:
                (above if identifier in product_ids else plane).append([x - 0.5, y - 0.5])
            break
    return (
        np.array(above, dtype=np.float32) if above else np.empty((0, 2), dtype=np.float32),
        np.array(plane, dtype=np.float32) if plane else np.empty((0, 2), dtype=np.float32),
    )


def prepare_normalized(
    sfm: Path, masks: Path, output: Path, *, images: Path, checkpoint: Path, seed_frame: int
) -> dict:
    from .files import read_json
    from .mat import recover_mat

    report = read_json(sfm / "report.json")
    original = read_model(sfm / report["source_model"] / "text")
    final = read_model(sfm / "undistorted/sparse/text")
    mask_images = {
        image["name"]: np.asarray(Image.open(masks / (image["name"] + ".png"))) > 0
        for image in original["images"].values()
    }
    points, background, colors = classify_points(original, mask_images)
    centers = np.array([np.linalg.inv(image["view"])[:3, 3] for image in final["images"].values()])
    refinement: dict = {"additional_positive_points": 0}
    mat = recover_mat(original, images)
    try:
        all_valid = valid_sparse_points(original)
        all_valid_xyz = (
            np.array([point["xyz"] for point in all_valid.values()])
            if all_valid
            else np.empty((0, 3))
        )
        plane_source = background if len(background) >= 20 else all_valid_xyz
        plane_inlier_mask: np.ndarray | None = None
        if mat:
            metric = np.array(mat["world_to_metric"])
            scale = mat["metres_per_sfm_unit"]
            normal, offset = metric[1, :3] / scale, float(metric[1, 3] / scale)
        else:
            normal, offset, plane_inlier_mask = fit_plane_inliers(np.array(plane_source), centers)
        sigma = plane_noise_sigma(plane_source, normal, offset, inliers=plane_inlier_mask)
        names = [path.name for path in sorted(images.glob("*.jpg"))]
        registered = {image["name"] for image in original["images"].values()}
        seed_frame = min(
            (i for i, name in enumerate(names) if name in registered),
            key=lambda i: abs(i - seed_frame),
        )
        if has_product_relief(points, centers, normal, offset, sigma):
            normalization(points, normal, offset)
            eligible = connected_product_points(original, points, normal, offset)
            extra = geometry_prompts(
                original, mask_images, points, normal, offset, names[seed_frame], eligible=eligible
            )
            additional = {
                frame: geometry_prompts(
                    original, mask_images, points, normal, offset, names[frame], eligible=eligible
                )
                for frame in range(0, len(names), 5)
                if names[frame] in registered and frame != seed_frame
            }
            additional = {frame: prompts for frame, prompts in additional.items() if len(prompts)}
            if len(extra) or additional:
                from .segmentation import segment

                refined = output / "refined_masks"
                refined.mkdir(exist_ok=True)
                refinement = segment(
                    images,
                    refined,
                    checkpoint,
                    seed_frame,
                    extra_points=extra,
                    additional_seeds=additional,
                    bootstrap_masks=masks,
                )
                refinement["additional_positive_points"] = len(extra) + sum(
                    map(len, additional.values())
                )
                refinement["source"] = (
                    "Above-ground sparse component anchored in bootstrap product observations; "
                    "five-frame conditioning interval fits SAM 2's seven-frame memory; no GT masks"
                )
                refinement["geometry_connected_points"] = len(eligible)
                mask_images = {
                    name: np.asarray(Image.open(refined / (name + ".png"))) > 0
                    for name in mask_images
                }
                points, background, colors = classify_points(original, mask_images)
                if mat is None:
                    normal, offset, _ = fit_plane_inliers(background, centers)
        else:
            from .segmentation import FrameGuidance, segment

            product_ids, plane_ids, anchor_points = discover_above_plane_product(
                original, centers, normal, offset, sigma, mask_images=mask_images
            )
            frame_projections = {
                i: frame_3d_projections(
                    original, names[i], product_ids, plane_ids, mask_images=mask_images
                )
                for i, name in enumerate(names)
                if name in registered
            }
            capable_seeds = [
                i for i, (above_xy, _) in frame_projections.items() if len(above_xy) >= 3
            ]
            if not capable_seeds:
                raise StageError(
                    "E_MASK_FAILED", "No registered frame has enough 3D product projections"
                )
            reseed_frame = (
                seed_frame
                if seed_frame in capable_seeds
                else min(capable_seeds, key=lambda i: abs(i - seed_frame))
            )
            guidance_frames = sorted(
                {reseed_frame, *(i for i in range(0, len(names), 5) if i in frame_projections)}
            )
            guidance: dict[int, FrameGuidance] = {}
            for frame in guidance_frames:
                prompts = geometry_prompts(
                    original,
                    mask_images,
                    anchor_points,
                    normal,
                    offset,
                    names[frame],
                    eligible=product_ids,
                )
                above_xy, plane_xy = frame_projections[frame]
                if len(prompts) and len(above_xy):
                    guidance[frame] = FrameGuidance(prompts, above_xy, plane_xy)
            refined = output / "refined_masks"
            refined.mkdir(exist_ok=True)
            refinement = segment(
                images,
                refined,
                checkpoint,
                reseed_frame,
                frame_guidance=guidance,
            )
            refinement["bootstrap_relief_rejected"] = True
            refinement["reseed_product_points"] = len(product_ids)
            refinement["reseed_plane_points"] = len(plane_ids)
            refinement["additional_positive_points"] = sum(
                len(item.prompts) for item in guidance.values()
            )
            refinement["source"] = (
                "3D above-plane sparse component re-seeded SAM 2 after flat or empty bootstrap "
                "mask; ground-plane exclusion active; no GT masks"
            )
            mask_images = {
                name: np.asarray(Image.open(refined / (name + ".png"))) > 0 for name in mask_images
            }
            points, background, colors = classify_points(original, mask_images)
            refined_source = background if len(background) >= 20 else all_valid_xyz
            refined_inlier_mask: np.ndarray | None = None
            if mat is None:
                normal, offset, refined_inlier_mask = fit_plane_inliers(refined_source, centers)
            refined_sigma = plane_noise_sigma(
                refined_source, normal, offset, inliers=refined_inlier_mask
            )
            if not has_product_relief(points, centers, normal, offset, refined_sigma):
                raise StageError(
                    "E_MASK_FAILED", "Refined masks do not isolate an above-ground 3D product"
                )
        keep = product_inliers(points, normal, offset)
        rejected_points = int((~keep).sum())
        points, colors = points[keep], colors[keep]
        transform = normalization(points, normal, offset)
    except ValueError as error:
        raise StageError("E_SFM_LOW_REGISTRATION", str(error)) from error
    normalized = transform_points(points, transform)
    valid_masks = np.array([0.03 <= mask.mean() <= 0.8 for mask in mask_images.values()])
    if valid_masks.mean() < 0.8:
        raise StageError(
            "E_MASK_FAILED", f"Only {valid_masks.mean():.0%} of final masks have valid area"
        )
    if np.median(np.linalg.norm(transform_points(centers, transform), axis=1)) < 1:
        raise StageError(
            "E_SFM_LOW_REGISTRATION", "Product extent exceeds the recovered camera orbit"
        )
    rotation = transform[:3, :3] / np.linalg.norm(transform[:3, 0])
    output_masks = output / "masks"
    output_masks.mkdir(exist_ok=True)
    views, intrinsics, names = [], [], []
    original_by_name = {image["name"]: image for image in original["images"].values()}
    for image in sorted(final["images"].values(), key=lambda item: item["name"]):
        camera = final["cameras"][image["camera"]]
        if camera["model"] != "PINHOLE":
            raise RuntimeError("Undistortion did not produce a PINHOLE camera")
        fx, fy, cx, cy = camera["params"]
        intrinsic = np.array([[fx, 0, cx], [0, fy, cy], [0, 0, 1]])
        center = transform_points(np.linalg.inv(image["view"])[None, :3, 3], transform)[0]
        view = np.eye(4)
        view[:3, :3] = image["view"][:3, :3] @ rotation.T
        view[:3, 3] = -view[:3, :3] @ center
        views.append(view)
        intrinsics.append(intrinsic)
        names.append(image["name"])
        source_camera = original["cameras"][original_by_name[image["name"]]["camera"]]
        if source_camera["model"] != "SIMPLE_RADIAL":
            raise RuntimeError("Unexpected original camera model")
        mask = undistort_mask(mask_images[image["name"]], source_camera, camera)
        Image.fromarray(mask * 255).save(output_masks / (image["name"] + ".png"))
    np.savez_compressed(
        output / "scene.npz",
        points=normalized.astype(np.float32),
        colors=np.array(colors, dtype=np.float32) / 255,
        views=np.array(views, dtype=np.float32),
        intrinsics=np.array(intrinsics, dtype=np.float32),
        names=np.array(names),
    )
    result = {
        "transform": transform.tolist(),
        "initial_product_points": len(points),
        "rejected_sparse_product_points": rejected_points,
        "background_points": len(background),
        "segmentation_refinement": refinement,
        "product_mask_valid_fraction": float(valid_masks.mean()),
        "capture_mat": mat,
        "normalized_radius_metres": (
            mat["metres_per_sfm_unit"] / float(np.linalg.norm(transform[:3, 0])) if mat else None
        ),
        "coverage": coverage(transform_points(centers, transform)),
        "image_root": "../sfm/undistorted/images",
    }
    write_json(output / "scene.json", result)
    return result


def undistort_mask(mask: np.ndarray, source_camera: dict, camera: dict) -> np.ndarray:
    f, ox, oy, radial = source_camera["params"]
    fx, fy, cx, cy = camera["params"]
    yy, xx = np.mgrid[: camera["height"], : camera["width"]]
    # COLMAP camera coordinates put the upper-left pixel center at (0.5, 0.5).
    x, y = (xx + 0.5 - cx) / fx, (yy + 0.5 - cy) / fy
    distortion = 1 + radial * (x * x + y * y)
    u, v = f * x * distortion + ox - 0.5, f * y * distortion + oy - 0.5
    valid = (u >= 0) & (v >= 0) & (u <= mask.shape[1] - 1) & (v <= mask.shape[0] - 1)
    output = np.zeros((camera["height"], camera["width"]), dtype=np.uint8)
    output[valid] = mask[np.floor(v[valid] + 0.5).astype(int), np.floor(u[valid] + 0.5).astype(int)]
    return output
