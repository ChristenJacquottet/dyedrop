"""Stage 8 — Preview multi-view 2D part mask lifting (`preview_depth_projection_v1`) and DDPL I/O.

Note: This CPU-runnable implementation projects Gaussian centers through a per-view
depth-buffer visibility filter with bilateral OKLab smoothing (`preview_depth_projection_v1`).
Full SPEC.md §10.2.8 GPU FlashSplat transmittance*alpha gradient lifting and M2 quality gates
(held-out mIoU >= 0.75, leakage <= 1.5, logo SSIM >= 0.97) remain distinct later acceptance work.
"""

from __future__ import annotations

import json
import re
import struct
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np

from ..color.oklab import srgb_to_oklab
from ..color.okshift import dc_to_rgb, part_reference_color

DDPL_MAGIC = b"DDPL"
DDPL_VERSION_LEGACY = 1  # Header + labels + membership (no lock bitset; exact byte length)
DDPL_VERSION = 2  # Header + labels + membership + mandatory packed lock bitset
DDPL_HEADER = struct.Struct("<4sHIH")
PART_LIFTING_METHOD = "preview_depth_projection_v1"

LOCK_KEYWORDS = frozenset(
    {"logo", "text", "label", "print", "wordmark", "badge", "brand", "emblem"}
)


def _slugify(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "_", name.strip().lower()).strip("_")
    return slug or "part"


def _title_name(name: str) -> str:
    clean = re.sub(r"[_-]+", " ", name.strip())
    return clean.title() if clean else "Part"


def is_lock_part_name(name: str) -> bool:
    tokens = set(re.findall(r"[a-z0-9]+", name.lower()))
    return bool(tokens & LOCK_KEYWORDS)


def _to_alpha(opacities: np.ndarray, *, already_alpha: bool) -> np.ndarray:
    arr = np.asarray(opacities, dtype=np.float64)
    if already_alpha:
        return np.clip(arr, 0.0, 1.0)
    return 1.0 / (1.0 + np.exp(-np.clip(arr, -30.0, 30.0)))


@dataclass(frozen=True)
class PartView:
    """One camera view with 2D candidate part masks and optional explicit locked-logo masks."""

    viewmat: np.ndarray  # (4, 4) world-to-camera (OpenCV: +Z forward, +X right, +Y down)
    intrinsics: np.ndarray  # (3, 3) camera matrix K
    part_masks: Mapping[str, np.ndarray]  # part_name -> (H, W) bool or float in [0, 1]
    locked_masks: Mapping[str, np.ndarray] | None = None
    weight: float = 1.0


@dataclass(frozen=True)
class PartManifestEntry:
    id: str
    label: int
    name: str
    locked: bool
    centroid: tuple[float, float, float]
    gaussian_count: int
    ref_oklab: tuple[float, float, float]

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "label": self.label,
            "name": self.name,
            "locked": self.locked,
            "centroid": [round(v, 6) for v in self.centroid],
            "gaussian_count": self.gaussian_count,
            "ref_oklab": [round(v, 6) for v in self.ref_oklab],
        }


@dataclass(frozen=True)
class PartsBinary:
    version: int
    count: int
    num_parts: int
    labels: np.ndarray  # (N,) uint8
    membership: np.ndarray  # (N,) uint8
    locked: np.ndarray  # (N,) bool


@dataclass(frozen=True)
class LiftedParts:
    labels: np.ndarray  # (N,) uint8
    membership: np.ndarray  # (N,) uint8
    locked: np.ndarray  # (N,) bool
    parts: list[PartManifestEntry]

    def manifest(self) -> dict[str, Any]:
        return {
            "version": DDPL_VERSION,
            "method": PART_LIFTING_METHOD,
            "gaussian_count": int(len(self.labels)),
            "num_parts": len(self.parts),
            "parts": [part.to_dict() for part in self.parts],
        }


def _pack_bool_bits(mask: np.ndarray) -> bytes:
    arr = np.asarray(mask, dtype=np.bool_)
    return np.packbits(arr, bitorder="little").tobytes()


def _unpack_bool_bits(data: bytes, count: int) -> np.ndarray:
    if not data:
        return np.zeros(count, dtype=np.bool_)
    bits = np.unpackbits(np.frombuffer(data, dtype=np.uint8), bitorder="little")
    return bits[:count].astype(np.bool_)


def write_parts_bin(
    path: Path,
    labels: np.ndarray,
    membership: np.ndarray,
    num_parts: int,
    locked: np.ndarray | None = None,
) -> Path:
    """Write DDPL v2 binary part labels, memberships, and mandatory packed locked bitmask."""
    labels_u8 = np.asarray(labels, dtype=np.uint8)
    membership_u8 = np.asarray(membership, dtype=np.uint8)
    count = int(len(labels_u8))
    if len(membership_u8) != count:
        raise ValueError("labels and membership arrays must have identical length")
    if num_parts < 1 or num_parts > 255:
        raise ValueError("num_parts must be in [1, 255]")
    if locked is not None and len(locked) != count:
        raise ValueError("locked mask array must have identical length to labels")
    locked_bits = (
        _pack_bool_bits(locked)
        if locked is not None
        else _pack_bool_bits(np.zeros(count, dtype=np.bool_))
    )
    payload = (
        DDPL_HEADER.pack(DDPL_MAGIC, DDPL_VERSION, count, num_parts)
        + labels_u8.tobytes()
        + membership_u8.tobytes()
        + locked_bits
    )
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(payload)
    return path


def read_parts_bin(path: Path) -> PartsBinary:
    """Read a DDPL binary part file, failing closed on any truncated or malformed tail."""
    data = path.read_bytes()
    if len(data) < DDPL_HEADER.size:
        raise ValueError(f"Truncated DDPL file: {path}")
    magic, version, count, num_parts = DDPL_HEADER.unpack_from(data, 0)
    if magic != DDPL_MAGIC:
        raise ValueError(f"Invalid DDPL magic: {magic!r}")
    if version not in (DDPL_VERSION_LEGACY, DDPL_VERSION):
        raise ValueError(f"Unsupported DDPL version: {version}")
    if num_parts < 1 or num_parts > 255:
        raise ValueError(f"Invalid DDPL num_parts: {num_parts}")

    offset = DDPL_HEADER.size
    base_end = offset + 2 * count
    bit_bytes = (count + 7) // 8

    if version == DDPL_VERSION_LEGACY:
        if len(data) != base_end:
            raise ValueError(
                f"Malformed DDPL v1 payload length in {path}: "
                f"expected {base_end} bytes, got {len(data)}"
            )
        locked = np.zeros(count, dtype=np.bool_)
    else:
        expected_v2 = base_end + bit_bytes
        if len(data) != expected_v2:
            raise ValueError(
                f"Truncated or malformed DDPL v2 lock bitset in {path}: "
                f"expected {expected_v2} bytes, got {len(data)}"
            )
        locked = _unpack_bool_bits(data[base_end:expected_v2], count)

    labels = np.frombuffer(data, dtype=np.uint8, count=count, offset=offset).copy()
    membership = np.frombuffer(data, dtype=np.uint8, count=count, offset=offset + count).copy()
    return PartsBinary(
        version=version,
        count=count,
        num_parts=num_parts,
        labels=labels,
        membership=membership,
        locked=locked,
    )


def _bilateral_smooth_labels(
    means: np.ndarray,
    lab: np.ndarray,
    labels: np.ndarray,
    membership: np.ndarray,
    locked: np.ndarray,
    *,
    k_neighbors: int = 8,
    sigma_lab: float = 0.14,
) -> tuple[np.ndarray, np.ndarray]:
    """Spatial + OKLab edge-preserving label smoothing over unlocked splats only.

    Locked splats (logos/labels) are never altered and never overwritten by neighbors.
    Uses a uniform spatial grid so smoothing scales cleanly to large Gaussian clouds
    without requiring SciPy.
    """
    n = len(means)
    if n < 2 or k_neighbors < 1:
        return labels, membership

    pts = np.asarray(means, dtype=np.float64)
    extent = float(np.linalg.norm(np.quantile(pts, 0.95, axis=0) - np.quantile(pts, 0.05, axis=0)))
    # Target ~12-20 points per grid cell on average along the 2D product surface.
    cell_size = max(extent / max(np.sqrt(n / 12.0), 4.0), 1e-4)
    coords = np.floor(pts / cell_size).astype(np.int64)
    buckets: dict[tuple[int, int, int], list[int]] = {}
    for idx, cell in enumerate(coords):
        key = (int(cell[0]), int(cell[1]), int(cell[2]))
        buckets.setdefault(key, []).append(idx)

    neighbor_offsets = [(dx, dy, dz) for dx in (-1, 0, 1) for dy in (-1, 0, 1) for dz in (-1, 0, 1)]
    out_labels = labels.copy()
    out_mem = membership.copy()
    sigma_xyz = cell_size * 1.25
    inv_2_xyz = 1.0 / (2.0 * sigma_xyz * sigma_xyz)
    inv_2_lab = 1.0 / (2.0 * sigma_lab * sigma_lab)

    # Pre-convert bucket lists to arrays once for fast vectorized neighborhood lookups.
    bucket_arrays = {key: np.asarray(idxs, dtype=np.int64) for key, idxs in buckets.items()}

    for key, idxs in bucket_arrays.items():
        # Gather unlocked points in this cell.
        unlocked_mask = ~locked[idxs]
        if not unlocked_mask.any():
            continue
        cell_unlocked = idxs[unlocked_mask]

        # Collect candidate neighbor pool from 3x3x3 adjacent cells (excluding locked splats).
        cand_parts = []
        kx, ky, kz = key
        for dx, dy, dz in neighbor_offsets:
            arr = bucket_arrays.get((kx + dx, ky + dy, kz + dz))
            if arr is not None:
                cand_parts.append(arr)
        cand = np.concatenate(cand_parts)
        cand = cand[~locked[cand]]
        if len(cand) < 2:
            continue

        # Compute pairwise distances between unlocked cell points and unlocked candidates.
        diff_xyz = pts[cell_unlocked, None, :] - pts[None, cand, :]
        d2_xyz = np.einsum("ijk,ijk->ij", diff_xyz, diff_xyz)
        k_eff = min(k_neighbors + 1, len(cand))
        if len(cand) > k_eff:
            top_idx = np.argpartition(d2_xyz, k_eff - 1, axis=1)[:, :k_eff]
            row_idx = np.arange(len(cell_unlocked))[:, None]
            nb_global = cand[top_idx]
            nb_d2_xyz = d2_xyz[row_idx, top_idx]
        else:
            nb_global = np.broadcast_to(cand[None, :], (len(cell_unlocked), len(cand)))
            nb_d2_xyz = d2_xyz

        diff_lab = lab[cell_unlocked, None, :] - lab[nb_global]
        d2_lab = np.einsum("ijk,ijk->ij", diff_lab, diff_lab)
        weights = np.exp(-nb_d2_xyz * inv_2_xyz - d2_lab * inv_2_lab)
        nb_labels = labels[nb_global]
        nb_mem = membership[nb_global].astype(np.float64)

        for local_i, global_i in enumerate(cell_unlocked):
            w_row = weights[local_i]
            l_row = nb_labels[local_i]
            m_row = nb_mem[local_i]
            unique_labels = np.unique(l_row)
            best_label = int(labels[global_i])
            best_score = -1.0
            for lbl in unique_labels:
                score = float(w_row[l_row == lbl].sum())
                if score > best_score:
                    best_score = score
                    best_label = int(lbl)
            out_labels[global_i] = best_label
            same = l_row == best_label
            w_same = w_row[same]
            w_sum = float(w_same.sum())
            if w_sum > 1e-12:
                out_mem[global_i] = int(
                    np.clip(round(float((w_same * m_row[same]).sum() / w_sum)), 0, 255)
                )

    return out_labels, out_mem


def lift_part_masks(
    means: np.ndarray,
    opacities: np.ndarray,
    fdc: np.ndarray,
    views: Sequence[PartView],
    *,
    scales: np.ndarray | None = None,
    opacities_are_alpha: bool = False,
    confidence_threshold: float = 0.5,
    lock_threshold: float = 0.45,
    min_part_fraction: float = 0.005,
    min_locked_gaussians: int = 1,
    merge_iou: float = 0.6,
    smooth_neighbors: int = 8,
    depth_bin_px: int = 2,
) -> LiftedParts:
    """Lift multi-view 2D part masks & locked-logo masks onto 3D Gaussians.

    Projects Gaussian centers onto each camera pose using a depth-aware visibility buffer
    to suppress back-side bleed-through, accumulates opacity- and visibility-weighted
    votes per candidate part, enforces 100% protection for locked-logo masks, applies
    spatial/OKLab edge-preserving smoothing to unlocked parts, and produces canonical
    labels, memberships, locked flags, and part metadata.
    """
    pts = np.asarray(means, dtype=np.float64)
    n = len(pts)
    if n == 0:
        raise ValueError("Cannot lift part masks for an empty Gaussian cloud")
    alpha = _to_alpha(opacities, already_alpha=opacities_are_alpha)
    fdc_arr = np.asarray(fdc, dtype=np.float64)
    lab = srgb_to_oklab(dc_to_rgb(fdc_arr))

    # Collect ordered candidate part names and whether each candidate is locked.
    candidate_locked: dict[str, bool] = {}
    for view in views:
        for name in view.part_masks:
            key = name.strip()
            candidate_locked[key] = candidate_locked.get(key, False) or is_lock_part_name(key)
        if view.locked_masks:
            for name in view.locked_masks:
                key = name.strip()
                candidate_locked[key] = True

    candidate_names = list(candidate_locked.keys())
    num_cands = len(candidate_names)
    cand_index = {name: i for i, name in enumerate(candidate_names)}
    votes = np.zeros((n, num_cands), dtype=np.float64)
    total_weight = np.zeros(n, dtype=np.float64)

    if scales is not None:
        scale_arr = np.asarray(scales, dtype=np.float64)
        median_radius = float(np.median(np.exp(np.clip(scale_arr, -12.0, 4.0))))
    else:
        extent = float(
            np.linalg.norm(np.quantile(pts, 0.9, axis=0) - np.quantile(pts, 0.1, axis=0))
        )
        median_radius = max(extent * 0.015, 1e-4)

    bin_px = max(int(depth_bin_px), 1)
    for view in views:
        if not view.part_masks and not view.locked_masks:
            continue
        sample_mask = next(iter((view.part_masks or view.locked_masks or {}).values()))
        height, width = sample_mask.shape[:2]
        viewmat = np.asarray(view.viewmat, dtype=np.float64)
        k_mat = np.asarray(view.intrinsics, dtype=np.float64)

        cam = pts @ viewmat[:3, :3].T + viewmat[:3, 3]
        z = cam[:, 2]
        valid = z > 1e-4
        if not valid.any():
            continue

        u = np.empty(n, dtype=np.float64)
        v = np.empty(n, dtype=np.float64)
        u[valid] = k_mat[0, 0] * (cam[valid, 0] / z[valid]) + k_mat[0, 2]
        v[valid] = k_mat[1, 1] * (cam[valid, 1] / z[valid]) + k_mat[1, 2]

        in_bounds = valid & (u >= 0.0) & (u < width - 0.5) & (v >= 0.0) & (v < height - 0.5)
        idx = np.flatnonzero(in_bounds)
        if len(idx) == 0:
            continue

        px = np.clip(np.rint(u[idx]).astype(np.int64), 0, width - 1)
        py = np.clip(np.rint(v[idx]).astype(np.int64), 0, height - 1)
        z_in = z[idx]

        # Front-surface z-buffer sized to projected Gaussian footprints so sparse surfaces form
        # solid occluders and back-side views never dilute front-facing masks.
        median_z = float(np.median(z_in))
        proj_radius_px = float(k_mat[0, 0]) * (1.8 * median_radius) / max(median_z, 1e-3)
        view_bin = max(bin_px, min(8, int(round(proj_radius_px))))
        bh = (height + view_bin - 1) // view_bin
        bw = (width + view_bin - 1) // view_bin
        bx = px // view_bin
        by = py // view_bin
        z_buf = np.full((bh, bw), np.inf, dtype=np.float64)
        opaque = alpha[idx] >= 0.1
        if opaque.any():
            np.minimum.at(z_buf, (by[opaque], bx[opaque]), z_in[opaque])
        else:
            np.minimum.at(z_buf, (by, bx), z_in)
        padded = np.pad(z_buf, 1, mode="edge")
        z_occ = np.minimum.reduce(
            [padded[dy : dy + bh, dx : dx + bw] for dy in range(3) for dx in range(3)]
        )
        z_min = z_occ[by, bx]
        depth_margin = max(3.5 * median_radius, 0.025 * median_z)
        depth_falloff = max(depth_margin * 0.75, 1e-4)
        excess = np.maximum(0.0, z_in - z_min - depth_margin)
        vis = np.exp(-excess / depth_falloff)

        w = np.maximum(alpha[idx], 0.05) * vis * float(view.weight)
        total_weight[idx] += w

        for name, mask in view.part_masks.items():
            ci = cand_index[name.strip()]
            m_val = np.asarray(mask, dtype=np.float64)[py, px]
            votes[idx, ci] += w * np.clip(m_val, 0.0, 1.0)
        if view.locked_masks:
            for name, mask in view.locked_masks.items():
                ci = cand_index[name.strip()]
                m_val = np.asarray(mask, dtype=np.float64)[py, px]
                # Avoid double-counting if the same name appeared in both dicts.
                if name not in view.part_masks:
                    votes[idx, ci] += w * np.clip(m_val, 0.0, 1.0)

    ratios = votes / (total_weight[:, None] + 1e-8) if num_cands > 0 else np.zeros((n, 0))

    # Merge strongly overlapping unlocked candidate masks (IoU > merge_iou) if requested.
    active_cands = list(range(num_cands))
    if merge_iou < 1.0 and num_cands > 1:
        kept: list[int] = []
        cand_sets = [
            ratios[:, ci]
            >= (lock_threshold if candidate_locked[candidate_names[ci]] else confidence_threshold)
            for ci in range(num_cands)
        ]
        # Keep locked candidates first and merge duplicates of the same lock state.
        order = sorted(
            range(num_cands),
            key=lambda ci: (candidate_locked[candidate_names[ci]], int(cand_sets[ci].sum())),
            reverse=True,
        )
        for ci in order:
            c_lock = candidate_locked[candidate_names[ci]]
            merged = False
            for existing in kept:
                if candidate_locked[candidate_names[existing]] != c_lock:
                    continue
                inter = int(np.count_nonzero(cand_sets[ci] & cand_sets[existing]))
                union = int(np.count_nonzero(cand_sets[ci] | cand_sets[existing]))
                if union > 0 and (inter / union) > merge_iou:
                    ratios[:, existing] = np.maximum(ratios[:, existing], ratios[:, ci])
                    merged = True
                    break
            if not merged:
                kept.append(ci)
        active_cands = sorted(kept)

    # Initial per-Gaussian assignment: label 0 is always "Body" fallback; candidates map to 1..K.
    raw_labels = np.zeros(n, dtype=np.uint8)
    raw_mem = np.full(n, 255, dtype=np.uint8)
    raw_locked = np.zeros(n, dtype=np.bool_)

    locked_cands = [ci for ci in active_cands if candidate_locked[candidate_names[ci]]]
    unlocked_cands = [ci for ci in active_cands if not candidate_locked[candidate_names[ci]]]

    if unlocked_cands:
        u_ratios = ratios[:, unlocked_cands]
        best_u_pos = np.argmax(u_ratios, axis=1)
        best_u_val = u_ratios[np.arange(n), best_u_pos]
        assign_u = best_u_val >= confidence_threshold
        for pos, ci in enumerate(unlocked_cands):
            mask_ci = assign_u & (best_u_pos == pos)
            raw_labels[mask_ci] = active_cands.index(ci) + 1
            raw_mem[mask_ci] = np.clip(np.rint(best_u_val[mask_ci] * 255.0), 0, 255).astype(
                np.uint8
            )

    # Locked logos/labels override unlocked parts when their ratio meets lock_threshold.
    if locked_cands:
        l_ratios = ratios[:, locked_cands]
        best_l_pos = np.argmax(l_ratios, axis=1)
        best_l_val = l_ratios[np.arange(n), best_l_pos]
        assign_l = best_l_val >= lock_threshold
        for pos, ci in enumerate(locked_cands):
            mask_ci = assign_l & (best_l_pos == pos)
            raw_labels[mask_ci] = active_cands.index(ci) + 1
            raw_mem[mask_ci] = np.clip(np.rint(best_l_val[mask_ci] * 255.0), 0, 255).astype(
                np.uint8
            )
            raw_locked[mask_ci] = True

    if smooth_neighbors > 0:
        raw_labels, raw_mem = _bilateral_smooth_labels(
            pts, lab, raw_labels, raw_mem, raw_locked, k_neighbors=smooth_neighbors
        )

    # Prune tiny parts below thresholds and compact label IDs sequentially starting at 0.
    min_unlocked = max(1, int(np.ceil(min_part_fraction * n)))
    surviving_raw: list[tuple[int, str, bool]] = []
    for pos, ci in enumerate(active_cands):
        raw_id = pos + 1
        name = candidate_names[ci]
        is_lock = candidate_locked[name]
        count = int(np.count_nonzero(raw_labels == raw_id))
        threshold = min_locked_gaussians if is_lock else min_unlocked
        if count >= threshold:
            surviving_raw.append((raw_id, name, is_lock))

    # Build compact label map; retain "Body" (0) if any splat stays unassigned or none survived.
    surviving_set = {raw_id for raw_id, _, _ in surviving_raw}
    fallback_mask = ~np.isin(raw_labels, list(surviving_set))
    include_body = bool(fallback_mask.any()) or not surviving_raw

    final_labels = np.zeros(n, dtype=np.uint8)
    final_mem = raw_mem.copy()
    final_locked = np.zeros(n, dtype=np.bool_)
    part_defs: list[tuple[int, str, str, bool]] = []
    used_ids: set[str] = set()

    next_label = 0
    if include_body:
        part_defs.append((0, "body", "Body", False))
        used_ids.add("body")
        final_mem[fallback_mask] = 255
        next_label = 1

    for raw_id, raw_name, is_lock in surviving_raw:
        base_slug = _slugify(raw_name)
        slug = base_slug
        suffix = 2
        while slug in used_ids:
            slug = f"{base_slug}_{suffix}"
            suffix += 1
        used_ids.add(slug)
        mask = raw_labels == raw_id
        final_labels[mask] = next_label
        if is_lock:
            final_locked[mask] = True
        part_defs.append((next_label, slug, _title_name(raw_name), is_lock))
        next_label += 1

    # Build canonical parts manifest with opacity-weighted centroids and OKLab reference colors.
    entries: list[PartManifestEntry] = []
    for label_id, slug, title, is_lock in part_defs:
        mask = final_labels == label_id
        count = int(np.count_nonzero(mask))
        if count > 0:
            w = np.maximum(alpha[mask], 1e-4)
            centroid_arr = (pts[mask] * w[:, None]).sum(axis=0) / w.sum()
            part_mem_u8 = np.where(mask, final_mem, 0).astype(np.uint8)
            ref = part_reference_color(fdc_arr, alpha, part_mem_u8)
            centroid = (float(centroid_arr[0]), float(centroid_arr[1]), float(centroid_arr[2]))
            ref_oklab = (float(ref[0]), float(ref[1]), float(ref[2]))
        else:
            centroid = (0.0, 0.0, 0.0)
            ref_oklab = (0.5, 0.0, 0.0)
        entries.append(
            PartManifestEntry(
                id=slug,
                label=label_id,
                name=title,
                locked=is_lock,
                centroid=centroid,
                gaussian_count=count,
                ref_oklab=ref_oklab,
            )
        )

    return LiftedParts(
        labels=final_labels,
        membership=final_mem,
        locked=final_locked,
        parts=entries,
    )


def write_parts_artifacts(output_dir: Path, lifted: LiftedParts) -> dict[str, Path]:
    """Write canonical `parts.bin` and `parts.json` into `output_dir`."""
    output_dir.mkdir(parents=True, exist_ok=True)
    bin_path = write_parts_bin(
        output_dir / "parts.bin",
        lifted.labels,
        lifted.membership,
        len(lifted.parts),
        lifted.locked,
    )
    json_path = output_dir / "parts.json"
    json_path.write_text(json.dumps(lifted.manifest(), indent=2) + "\n", encoding="utf-8")
    return {"parts_bin": bin_path, "parts_json": json_path}
