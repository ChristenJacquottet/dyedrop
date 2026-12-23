from __future__ import annotations

import gzip
import json
import math
import struct
from pathlib import Path

import numpy as np
import pytest

from dyedrop_worker.color.okshift import dc_to_rgb, rgb_to_dc
from dyedrop_worker.reconstruction.parts import (
    PartView,
    lift_part_masks,
    read_parts_bin,
    write_parts_artifacts,
)
from dyedrop_worker.reconstruction.spz import (
    SplatCloud,
    decimate_splats,
    export_web_bundle,
    read_ply,
    read_spz,
    write_ply,
    write_spz,
)


def _look_at_opencv(eye: np.ndarray, target: np.ndarray) -> np.ndarray:
    """Build an OpenCV-convention world-to-camera matrix (+Z forward, +X right, +Y down)."""
    forward = target - eye
    forward = forward / np.linalg.norm(forward)
    up_world = np.array([0.0, 1.0, 0.0], dtype=np.float64)
    right = np.cross(forward, up_world)
    right = right / np.linalg.norm(right)
    down = np.cross(forward, right)
    rot = np.stack([right, down, forward], axis=0)
    view = np.eye(4, dtype=np.float64)
    view[:3, :3] = rot
    view[:3, 3] = -rot @ eye
    return view


def _render_cylinder_part_masks(
    radius: float,
    viewmat: np.ndarray,
    intrinsics: np.ndarray,
    width: int,
    height: int,
) -> tuple[dict[str, np.ndarray], dict[str, np.ndarray]]:
    """Render exact ray-cast 2D part masks & locked logo masks for the synthetic bottle cylinder."""
    rot = viewmat[:3, :3]
    trans = viewmat[:3, 3]
    cam_origin = -rot.T @ trans  # world space camera center

    yy, xx = np.mgrid[0:height, 0:width].astype(np.float64)
    dirs_cam = np.stack(
        [
            (xx - intrinsics[0, 2]) / intrinsics[0, 0],
            (yy - intrinsics[1, 2]) / intrinsics[1, 1],
            np.ones_like(xx),
        ],
        axis=-1,
    )
    dirs_world = dirs_cam @ rot  # (H, W, 3)

    # Intersect rays p(t) = o + t * d with cylinder x^2 + z^2 = radius^2, y in [0, 1].
    ox, oy, oz = cam_origin
    dx, dy, dz = dirs_world[..., 0], dirs_world[..., 1], dirs_world[..., 2]
    a = dx * dx + dz * dz
    b = 2.0 * (ox * dx + oz * dz)
    c = ox * ox + oz * oz - radius * radius
    disc = b * b - 4.0 * a * c
    hit = (disc >= 0.0) & (a > 1e-12)
    sqrt_disc = np.sqrt(np.maximum(disc, 0.0))
    t0 = (-b - sqrt_disc) / np.where(hit, 2.0 * a, 1.0)
    t1 = (-b + sqrt_disc) / np.where(hit, 2.0 * a, 1.0)
    y0 = oy + t0 * dy
    y1 = oy + t1 * dy
    valid0 = hit & (t0 > 0.0) & (y0 >= 0.0) & (y0 <= 1.0)
    valid1 = hit & (t1 > 0.0) & (y1 >= 0.0) & (y1 <= 1.0)
    t = np.where(valid0, t0, np.where(valid1, t1, np.nan))
    valid = np.isfinite(t)

    hx = ox + t * dx
    hy = oy + t * dy
    hz = oz + t * dz

    front_logo = valid & (hz > 0.20) & (np.abs(hx) < 0.16) & (hy >= 0.38) & (hy <= 0.62)
    base_mask = valid & (hy < 0.22) & ~front_logo
    cap_mask = valid & (hy >= 0.78) & ~front_logo
    upper_mask = valid & ~base_mask & ~cap_mask & ~front_logo
    return (
        {"base": base_mask, "upper": upper_mask, "cap": cap_mask},
        {"logo": front_logo},
    )


def test_part_lifting_recovers_parts_and_protects_front_logo_without_back_bleed(tmp_path: Path):
    rng = np.random.default_rng(101)
    # Build a hollow synthetic bottle cylinder so front and back surfaces overlap in 2D projections.
    theta = rng.uniform(0, 2 * np.pi, 1800)
    y = rng.uniform(0.0, 1.0, 1800)
    radius = 0.32
    x = radius * np.cos(theta)
    z = radius * np.sin(theta)
    means = np.stack([x, y, z], axis=-1).astype(np.float32)

    # Ground-truth parts:
    # 0 = base (y < 0.22), 1 = body_panel (0.22 <= y < 0.78), 2 = cap (y >= 0.78),
    # 3 = logo (ONLY on front face z > 0.20, |x| < 0.16, 0.38 <= y <= 0.62)
    gt_names = ["base", "upper", "cap", "logo"]
    gt_ids = np.ones(len(means), dtype=np.int32)
    gt_ids[y < 0.22] = 0
    gt_ids[y >= 0.78] = 2
    front_logo = (z > 0.20) & (np.abs(x) < 0.16) & (y >= 0.38) & (y <= 0.62)
    gt_ids[front_logo] = 3
    back_behind_logo = (z < -0.20) & (np.abs(x) < 0.16) & (y >= 0.38) & (y <= 0.62)
    assert int(front_logo.sum()) >= 40
    assert int(back_behind_logo.sum()) >= 40

    palette = np.array(
        [
            [0.14, 0.15, 0.17],  # base dark charcoal
            [0.82, 0.30, 0.20],  # upper terracotta
            [0.18, 0.42, 0.72],  # cap cobalt
            [0.95, 0.95, 0.93],  # logo crisp white
        ],
        dtype=np.float64,
    )
    rgb = np.clip(palette[gt_ids] + rng.normal(0.0, 0.015, (len(means), 3)), 0.01, 0.99)
    fdc = rgb_to_dc(rgb).astype(np.float32)
    opacities = np.full(len(means), 2.5, dtype=np.float32)  # sigmoid ~ 0.924
    scales = np.full((len(means), 3), math.log(0.018), dtype=np.float32)

    width, height = 220, 220
    k_mat = np.array([[280.0, 0.0, width / 2], [0.0, 280.0, height / 2], [0.0, 0.0, 1.0]])
    target = np.array([0.0, 0.5, 0.0])
    views: list[PartView] = []
    for deg in range(0, 360, 24):
        rad = math.radians(deg)
        eye = np.array([2.2 * math.sin(rad), 0.75, 2.2 * math.cos(rad)])
        viewmat = _look_at_opencv(eye, target)
        part_masks, locked_masks = _render_cylinder_part_masks(
            radius, viewmat, k_mat, width, height
        )
        views.append(
            PartView(
                viewmat=viewmat,
                intrinsics=k_mat,
                part_masks=part_masks,
                locked_masks=locked_masks,
            )
        )

    lifted = lift_part_masks(means, opacities, fdc, views, scales=scales)
    name_to_label = {entry.id: entry.label for entry in lifted.parts}
    assert set(name_to_label) >= {"base", "upper", "cap", "logo"}

    logo_entry = next(entry for entry in lifted.parts if entry.id == "logo")
    assert logo_entry.locked is True
    for entry in lifted.parts:
        if entry.id != "logo":
            assert entry.locked is False

    # Verify >=95% overall part recovery across all 4 parts.
    expected_labels = np.array([name_to_label[gt_names[i]] for i in gt_ids], dtype=np.uint8)
    accuracy = float((lifted.labels == expected_labels).mean())
    assert accuracy >= 0.95, f"Expected >=95% part recovery, got {accuracy:.3%}"

    # Verify 100% logo-lock fidelity on front logo and zero bleed onto back surface behind logo.
    assert bool(lifted.locked[front_logo].all()), "Every front logo splat must be locked"
    assert not bool(lifted.locked[back_behind_logo].any()), (
        "Front logo mask must not bleed onto back-side splats"
    )

    # Verify DDPL v2 binary + JSON manifest round-trip and fail-closed lock bitset checks.
    artifacts = write_parts_artifacts(tmp_path, lifted)
    parsed = read_parts_bin(artifacts["parts_bin"])
    assert parsed.version == 2
    assert parsed.count == len(means)
    assert parsed.num_parts == len(lifted.parts)
    assert np.array_equal(parsed.labels, lifted.labels)
    assert np.array_equal(parsed.membership, lifted.membership)
    assert np.array_equal(parsed.locked, lifted.locked)

    # Truncating or removing the v2 lock bitset MUST fail closed (never decode as unlocked).
    raw_bytes = artifacts["parts_bin"].read_bytes()
    truncated_path = tmp_path / "parts_truncated.bin"
    truncated_path.write_bytes(raw_bytes[:-1])
    with pytest.raises(ValueError, match="Truncated or malformed DDPL v2 lock bitset"):
        read_parts_bin(truncated_path)
    no_tail_path = tmp_path / "parts_no_tail.bin"
    no_tail_path.write_bytes(raw_bytes[: 12 + 2 * len(means)])
    with pytest.raises(ValueError, match="Truncated or malformed DDPL v2 lock bitset"):
        read_parts_bin(no_tail_path)

    manifest = json.loads(artifacts["parts_json"].read_text(encoding="utf-8"))
    assert manifest["method"] == "preview_depth_projection_v1"
    assert manifest["gaussian_count"] == len(means)
    assert sum(p["gaussian_count"] for p in manifest["parts"]) == len(means)
    assert any(p["id"] == "logo" and p["locked"] is True for p in manifest["parts"])


def test_spz_v2_and_ply_roundtrip_and_compression_ratio(tmp_path: Path):
    rng = np.random.default_rng(2026)
    n = 12_000
    means = rng.uniform(-1.5, 1.5, (n, 3)).astype(np.float32)
    scales = rng.uniform(-6.5, -1.5, (n, 3)).astype(np.float32)
    raw_q = rng.normal(0.0, 1.0, (n, 4))
    raw_q /= np.linalg.norm(raw_q, axis=1, keepdims=True)
    quats = raw_q.astype(np.float32)
    opacities = rng.uniform(-2.5, 3.5, n).astype(np.float32)
    rgb = rng.uniform(0.05, 0.95, (n, 3))
    sh0 = rgb_to_dc(rgb).astype(np.float32)
    shN = rng.uniform(-0.35, 0.35, (n, 15, 3)).astype(np.float32)

    cloud = SplatCloud(
        means=means, scales=scales, quats=quats, opacities=opacities, sh0=sh0, shN=shN
    )

    # PLY exact round-trip.
    ply_path = write_ply(tmp_path / "model.ply", cloud)
    from_ply = read_ply(ply_path)
    assert from_ply.count == n
    assert np.allclose(from_ply.means, means, atol=1e-6)
    assert np.allclose(from_ply.scales, scales, atol=1e-6)
    assert np.allclose(from_ply.opacities, opacities, atol=1e-6)
    assert np.allclose(from_ply.sh0, sh0, atol=1e-6)
    assert from_ply.shN is not None and np.allclose(from_ply.shN, shN, atol=1e-6)

    # SPZ v2 degree-3 round-trip and size reduction.
    spz_full = write_spz(tmp_path / "model_sh3.spz", cloud, sh_degree=3)
    spz_dc = write_spz(tmp_path / "model_dc.spz", cloud, sh_degree=0)
    ply_bytes = ply_path.stat().st_size
    assert spz_full.stat().st_size < ply_bytes / 3.0
    assert spz_dc.stat().st_size < ply_bytes / 10.0

    restored = read_spz(spz_full)
    assert restored.count == n
    assert restored.sh_degree == 3
    # 12 fractional bits -> max quantization error <= 0.5 / 4096 = 1.22e-4
    assert float(np.max(np.abs(restored.means - means))) <= 2.5e-4
    # 1/16 scale quantization -> max error <= 1/32
    assert float(np.max(np.abs(restored.scales - scales))) <= 0.032
    # Alpha quantization -> max error <= 1/255
    assert float(np.max(np.abs(restored.alpha() - cloud.alpha()))) <= 0.0045
    # SH DC RGB -> max error <= 0.015
    assert float(np.max(np.abs(dc_to_rgb(restored.sh0) - dc_to_rgb(sh0)))) <= 0.015
    # Quaternion geodesic accuracy (SPZ v2 reconstructs w = sqrt(1 - |xyz|^2))
    dots = np.abs(np.sum(restored.quats * quats, axis=1))
    assert float(np.mean(dots)) > 0.9998
    assert float(np.median(dots)) > 0.99995
    assert float(np.quantile(dots, 0.01)) > 0.997
    assert float(np.min(dots)) > 0.99
    # Higher-order SH quantization tolerance (4-bit bucket = 16/128 = 0.125 -> half-step 0.0625)
    assert restored.shN is not None
    assert float(np.max(np.abs(restored.shN - shN))) <= 0.07

    # Verify exact Niantic SPZ v2 binary header & section byte lengths on decompressed stream.
    decompressed = gzip.decompress(spz_full.read_bytes())
    magic, version, num_points, sh_deg, frac_bits, flags, reserved = struct.unpack_from(
        "<III4B", decompressed, 0
    )
    assert magic == 0x5053474E and version == 2 and num_points == n
    assert sh_deg == 3 and frac_bits == 12 and flags == 1 and reserved == 0
    assert len(decompressed) == 16 + n * (9 + 1 + 3 + 3 + 3 + 15 * 3)

    # Decimation and web bundle export with lockstep parts.bin keeping 100% of locked splats.
    labels = (np.arange(n) % 4).astype(np.uint8)
    membership = np.full(n, 240, dtype=np.uint8)
    # Compact 400-splat locked logo group (must survive lite decimation unchanged).
    locked = np.zeros(n, dtype=np.bool_)
    locked[:400] = True
    labels[:400] = 3
    sub, kept = decimate_splats(cloud, 2_000, preserve_mask=locked)
    assert sub.count == 2_000 and len(kept) == 2_000
    assert int(locked[kept].sum()) == 400
    bundle = export_web_bundle(
        cloud,
        tmp_path / "bundle",
        labels=labels,
        membership=membership,
        locked=locked,
        num_parts=4,
        desktop_max=4_000,
        lite_max=1_500,
    )
    desktop_cloud = read_spz(bundle["desktop_spz"])
    lite_cloud = read_spz(bundle["lite_spz"])
    desktop_parts = read_parts_bin(bundle["desktop_parts"])
    lite_parts = read_parts_bin(bundle["lite_parts"])
    assert desktop_cloud.count == desktop_parts.count == 4_000
    assert lite_cloud.count == lite_parts.count == 1_500
    assert int(desktop_parts.locked.sum()) == 400
    assert int(lite_parts.locked.sum()) == 400
