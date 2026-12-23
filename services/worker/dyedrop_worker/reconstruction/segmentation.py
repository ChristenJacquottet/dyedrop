"""SAM 2 video propagation; geometric masks are never substituted for real inference."""

from __future__ import annotations

import gc
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from PIL import Image

from ..errors import StageError
from .files import write_json
from .masks import clean_mask as clean_mask
from .masks import components
from .mat import marker_background
from .models import verify_model


@dataclass(frozen=True)
class FrameGuidance:
    prompts: np.ndarray
    above_points: np.ndarray
    plane_points: np.ndarray


def is_above_plane_mask(
    mask: np.ndarray, above_points: np.ndarray, plane_points: np.ndarray
) -> bool:
    """Reject SAM candidates that segment the floor/table or bleed across it."""
    if len(above_points) == 0:
        return False
    height, width = mask.shape
    pu = np.clip(np.floor(above_points[:, 0]).astype(int), 0, width - 1)
    pv = np.clip(np.floor(above_points[:, 1]).astype(int), 0, height - 1)
    pos_hits = int(mask[pv, pu].sum())
    if len(plane_points) == 0:
        return pos_hits >= 1
    nu = np.clip(np.floor(plane_points[:, 0]).astype(int), 0, width - 1)
    nv = np.clip(np.floor(plane_points[:, 1]).astype(int), 0, height - 1)
    neg_hits = int(mask[nv, nu].sum())
    return pos_hits >= max(1, neg_hits * 2) and neg_hits <= max(2, int(len(plane_points) * 0.03))


def _select_negative_prompts(
    above_points: np.ndarray, plane_points: np.ndarray, limit: int = 8
) -> np.ndarray:
    if len(plane_points) == 0 or len(above_points) == 0:
        return np.empty((0, 2), dtype=np.float32)
    x0, y0 = above_points.min(axis=0)
    x1, y1 = above_points.max(axis=0)
    pad = float(max(x1 - x0, y1 - y0)) * 0.6 + 30.0
    separated = (
        np.linalg.norm(plane_points[:, None] - above_points[None], axis=-1).min(axis=1) >= 12
    )
    nearby = plane_points[
        separated
        & (plane_points[:, 0] >= x0 - pad)
        & (plane_points[:, 0] <= x1 + pad)
        & (plane_points[:, 1] >= y0 - pad)
        & (plane_points[:, 1] <= y1 + pad)
    ]
    pool = nearby if len(nearby) >= 4 else plane_points[separated]
    if len(pool) == 0:
        return np.empty((0, 2), dtype=np.float32)
    selected = [pool[0]]
    while len(selected) < min(limit, len(pool)):
        distances = np.linalg.norm(pool[:, None] - np.array(selected)[None], axis=-1).min(axis=1)
        if float(distances.max()) < 25.0:
            break
        selected.append(pool[int(distances.argmax())])
    return np.array(selected, dtype=np.float32)


def _guided_frame_mask(
    image_predictor,
    guidance: FrameGuidance,
    width: int,
    height: int,
    forbidden: np.ndarray | None,
) -> tuple[np.ndarray, int]:
    combined = np.zeros((height, width), dtype=bool)
    if len(guidance.prompts) == 0 or len(guidance.above_points) == 0:
        return combined, 0
    neg_prompt = _select_negative_prompts(guidance.above_points, guidance.plane_points)
    x0, y0 = guidance.above_points.min(axis=0)
    x1, y1 = guidance.above_points.max(axis=0)
    span_x, span_y = max(float(x1 - x0), 40.0), max(float(y1 - y0), 40.0)
    box = np.array(
        [
            max(0.0, float(x0) - 0.35 * span_x),
            max(0.0, float(y0) - 0.35 * span_y),
            min(float(width - 1), float(x1) + 0.35 * span_x),
            min(float(height - 1), float(y1) + 0.35 * span_y),
        ],
        dtype=np.float32,
    )
    all_coords = (
        np.concatenate([guidance.prompts, neg_prompt], axis=0)
        if len(neg_prompt)
        else guidance.prompts
    )
    all_labels = np.concatenate(
        [np.ones(len(guidance.prompts), dtype=np.int32), np.zeros(len(neg_prompt), dtype=np.int32)]
    )
    accepted = 0
    for box_arg in (box, None):
        cands, conf, _ = image_predictor.predict(
            point_coords=all_coords,
            point_labels=all_labels,
            box=box_arg,
            multimask_output=True,
        )
        keep = [
            i
            for i in range(len(cands))
            if is_above_plane_mask(
                cands[i].astype(bool), guidance.above_points, guidance.plane_points
            )
        ]
        if not keep:
            continue
        try:
            best = choose_seed(
                cands[keep], conf[keep], guidance.prompts[:1], min_area=0.005, forbidden=forbidden
            )
            combined |= cands[keep[best]].astype(bool)
            accepted += 1
        except StageError:
            continue
    for point in guidance.prompts:
        coords = (
            np.concatenate([point[None], neg_prompt], axis=0) if len(neg_prompt) else point[None]
        )
        labels = np.concatenate(
            [np.ones(1, dtype=np.int32), np.zeros(len(neg_prompt), dtype=np.int32)]
        )
        parts, scores, _ = image_predictor.predict(
            point_coords=coords, point_labels=labels, multimask_output=True
        )
        keep = [
            i
            for i in range(len(parts))
            if is_above_plane_mask(
                parts[i].astype(bool), guidance.above_points, guidance.plane_points
            )
        ]
        if not keep:
            continue
        try:
            best = choose_seed(
                parts[keep], scores[keep], point[None], min_area=0.003, forbidden=forbidden
            )
            combined |= parts[keep[best]].astype(bool)
            accepted += 1
        except StageError:
            continue
    return (clean_mask(combined) if combined.any() else combined), accepted


def choose_seed(
    candidates: np.ndarray,
    confidence: np.ndarray,
    points: np.ndarray | None = None,
    *,
    min_area: float = 0.03,
    forbidden: np.ndarray | None = None,
) -> int:
    height, width = candidates.shape[1:]
    areas = candidates.mean(axis=(1, 2))
    points = np.array([[width / 2, height / 2]]) if points is None else points
    regions = components(forbidden) if forbidden is not None and forbidden.any() else None
    region_areas = np.bincount(regions.ravel()) if regions is not None else None
    plausible = []
    for index, mask in enumerate(candidates):
        if not min_area <= areas[index] <= 0.8:
            continue
        if regions is not None and region_areas is not None:
            covered = np.bincount(regions[mask.astype(bool)], minlength=len(region_areas))
            if np.any(covered[1:] / region_areas[1:].clip(1) > 0.05):
                continue
        if any(
            not mask[int(np.clip(y, 0, height - 1)), int(np.clip(x, 0, width - 1))]
            for x, y in points
        ):
            continue
        y, x = np.nonzero(mask)
        # The capture guide requires the whole product at about half the frame.
        # Reject a large bounded patch of the table even when it avoids image edges.
        if x.max() - x.min() >= width * 0.8 or y.max() - y.min() >= height * 0.8:
            continue
        if x.min() < 2 or y.min() < 2 or x.max() >= width - 2 or y.max() >= height - 2:
            continue
        plausible.append(index)
    if not plausible:
        raise StageError("E_MASK_FAILED", "No fully framed center-point product mask")
    return max(plausible, key=lambda i: (confidence[i], areas[i]))


def segment(
    images: Path,
    directory: Path,
    checkpoint: Path,
    seed_frame: int,
    extra_points: np.ndarray | None = None,
    additional_seeds: dict[int, np.ndarray] | None = None,
    bootstrap_masks: Path | None = None,
    require_valid: bool = True,
    *,
    frame_guidance: dict[int, FrameGuidance] | None = None,
) -> dict:
    import torch
    from sam2.build_sam import build_sam2_video_predictor
    from sam2.sam2_image_predictor import SAM2ImagePredictor

    verify_model(checkpoint, "sam2.1_hiera_large.pt")
    torch.cuda.reset_peak_memory_stats()
    predictor = build_sam2_video_predictor(
        "configs/sam2.1/sam2.1_hiera_l.yaml",
        str(checkpoint),
        device="cuda",
        apply_postprocessing=False,
    )
    names = sorted(images.glob("*.jpg"))
    width, height = Image.open(names[seed_frame]).size
    points = np.array([[width / 2, height / 2]], dtype=np.float32)
    areas = np.zeros(len(names), dtype=float)
    state = None
    candidate_areas = np.zeros(0, dtype=float)
    confidence = np.zeros(0, dtype=float)
    refined_frames: list[dict] = []
    bootstrap_seeded = True
    seed_method = "highest-confidence plausible center/box candidate; exclude detected mat markers"
    with torch.inference_mode(), torch.autocast("cuda", dtype=torch.bfloat16):
        image_predictor = SAM2ImagePredictor(predictor)
        seed_pixels = np.array(Image.open(names[seed_frame]).convert("RGB"))
        forbidden = marker_background(seed_pixels)
        image_predictor.set_image(seed_pixels)
        if frame_guidance is not None:
            if seed_frame not in frame_guidance:
                raise StageError("E_MASK_FAILED", "Missing 3D guidance on seed frame")
            seed_method = (
                "3D above-plane product projections with ground-plane background exclusion"
            )
            seed_mask, seed_parts = _guided_frame_mask(
                image_predictor, frame_guidance[seed_frame], width, height, forbidden
            )
            if not seed_mask.any():
                raise StageError(
                    "E_MASK_FAILED", "3D-guided product re-seeding found no valid product mask"
                )
            write_json(
                directory / "seed.json",
                {
                    "mode": "3d_above_plane_reseed",
                    "seed_frame": seed_frame,
                    "points": frame_guidance[seed_frame].prompts.tolist(),
                    "above_points": len(frame_guidance[seed_frame].above_points),
                    "plane_points": len(frame_guidance[seed_frame].plane_points),
                    "accepted_candidates": seed_parts,
                    "area": float(seed_mask.mean()),
                },
            )
            Image.fromarray(seed_mask.astype(np.uint8) * 255).save(directory / "seed-mask.png")
            state = predictor.init_state(
                str(images), offload_video_to_cpu=True, offload_state_to_cpu=True
            )
            predictor.add_new_mask(state, frame_idx=seed_frame, obj_id=1, mask=seed_mask)
            for frame, guidance in sorted(frame_guidance.items()):
                if frame == seed_frame:
                    continue
                frame_pixels = np.array(Image.open(names[frame]).convert("RGB"))
                forbidden = marker_background(frame_pixels)
                image_predictor.set_image(frame_pixels)
                combined, accepted = _guided_frame_mask(
                    image_predictor, guidance, width, height, forbidden
                )
                if accepted and combined.any():
                    predictor.add_new_mask(state, frame_idx=frame, obj_id=1, mask=combined)
                    refined_frames.append({"frame": frame, "parts": accepted})
                    Image.fromarray(combined.astype(np.uint8) * 255).save(
                        directory / f"seed-mask-{frame:06d}.png"
                    )
            del image_predictor
        else:
            candidates, confidence, _ = image_predictor.predict(
                point_coords=points,
                point_labels=np.ones(len(points), dtype=np.int32),
                multimask_output=True,
            )
            boxed, boxed_confidence, _ = image_predictor.predict(
                point_coords=points,
                point_labels=np.ones(len(points), dtype=np.int32),
                box=np.array([width * 0.15, height * 0.1, width * 0.85, height * 0.9]),
                multimask_output=True,
            )
            candidates = np.concatenate([candidates, boxed])
            confidence = np.concatenate([confidence, boxed_confidence])
            candidate_areas = candidates.mean(axis=(1, 2))
            try:
                chosen = choose_seed(candidates, confidence, points, forbidden=forbidden)
            except StageError:
                if require_valid or extra_points is not None or additional_seeds is not None:
                    raise
                bootstrap_seeded = False
                chosen = -1
            if not bootstrap_seeded:
                del image_predictor
                empty = Image.fromarray(np.zeros((height, width), dtype=np.uint8))
                write_json(
                    directory / "seed.json",
                    {
                        "areas": candidate_areas.tolist(),
                        "confidence": confidence.tolist(),
                        "chosen": None,
                        "bootstrap_seeded": False,
                        "points": points.tolist(),
                        "parts": [],
                    },
                )
                empty.save(directory / "seed-mask.png")
                for path in names:
                    empty.save(directory / (path.name + ".png"))
            else:
                seed_mask = candidates[chosen].astype(bool)
                # A multipart product can be split into separate semantic objects (e.g.
                # upper and sole). Add independently prompted parts at triangulated
                # above-ground observations, rather than forcing one ambiguous label.
                part_seeds = []
                if extra_points is not None:
                    for point in extra_points:
                        parts, scores, _ = image_predictor.predict(
                            point_coords=point[None],
                            point_labels=np.ones(1, dtype=np.int32),
                            multimask_output=True,
                        )
                        try:
                            part = choose_seed(
                                parts, scores, point[None], min_area=0.003, forbidden=forbidden
                            )
                        except StageError:
                            continue
                        seed_mask |= parts[part].astype(bool)
                        part_seeds.append(
                            {"point": point.tolist(), "area": float(parts[part].mean())}
                        )
                write_json(
                    directory / "seed.json",
                    {
                        "areas": candidate_areas.tolist(),
                        "confidence": confidence.tolist(),
                        "chosen": chosen,
                        "bootstrap_seeded": True,
                        "points": points.tolist(),
                        "parts": part_seeds,
                    },
                )
                Image.fromarray(seed_mask.astype(np.uint8) * 255).save(directory / "seed-mask.png")
                state = predictor.init_state(
                    str(images), offload_video_to_cpu=True, offload_state_to_cpu=True
                )
                predictor.add_new_mask(state, frame_idx=seed_frame, obj_id=1, mask=seed_mask)
                for frame, prompts in (additional_seeds or {}).items():
                    if frame == seed_frame or bootstrap_masks is None:
                        continue
                    frame_pixels = np.array(Image.open(names[frame]).convert("RGB"))
                    forbidden = marker_background(frame_pixels)
                    image_predictor.set_image(frame_pixels)
                    combined = (
                        np.array(Image.open(bootstrap_masks / (names[frame].name + ".png"))) > 0
                    )
                    accepted = 0
                    for point in prompts:
                        parts, scores, _ = image_predictor.predict(
                            point_coords=point[None],
                            point_labels=np.ones(1, dtype=np.int32),
                            multimask_output=True,
                        )
                        try:
                            part = choose_seed(
                                parts, scores, point[None], min_area=0.003, forbidden=forbidden
                            )
                        except StageError:
                            continue
                        combined |= parts[part].astype(bool)
                        accepted += 1
                    if accepted:
                        predictor.add_new_mask(state, frame_idx=frame, obj_id=1, mask=combined)
                        refined_frames.append({"frame": frame, "parts": accepted})
                        Image.fromarray(combined.astype(np.uint8) * 255).save(
                            directory / f"seed-mask-{frame:06d}.png"
                        )
                del image_predictor
        if state is not None:
            for reverse in [False, True]:
                for index, _, logits in predictor.propagate_in_video(
                    state, start_frame_idx=seed_frame, reverse=reverse
                ):
                    mask = clean_mask((logits[0, 0] > 0).cpu().numpy())
                    areas[index] = mask.mean()
                    Image.fromarray(mask.astype(np.uint8) * 255).save(
                        directory / (names[index].name + ".png")
                    )
    valid = (areas >= 0.03) & (areas <= 0.8)
    if require_valid and valid.mean() < 0.8:
        raise StageError("E_MASK_FAILED", f"Only {valid.mean():.0%} of masks have valid area")
    result = {
        "model": "sam2.1_hiera_large",
        "bootstrap_only": not require_valid,
        "bootstrap_seeded": bootstrap_seeded,
        "seed_frame": seed_frame,
        "valid_fraction": float(valid.mean()),
        "mean_area": float(areas.mean()),
        "peak_vram_bytes": torch.cuda.max_memory_allocated(),
        "peak_reserved_vram_bytes": torch.cuda.max_memory_reserved(),
        "seed_method": seed_method,
        "seed_candidate_areas": candidate_areas.tolist(),
        "seed_confidence": confidence.tolist(),
        "additional_conditioning_frames": refined_frames,
    }
    del predictor, state
    gc.collect()
    torch.cuda.empty_cache()
    return result
