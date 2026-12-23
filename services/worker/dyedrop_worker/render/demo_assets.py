"""Deterministic rights-cleared 3D Gaussian Splat demo products (Sneaker & Matte Bottle).

Generates surface-aligned anisotropic 3D Gaussians with studio softbox shading, DDPL
part labels (including locked logos), compact Niantic SPZ v2 files, and product manifests.
"""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any

import numpy as np

from ..color.okshift import part_reference_color, rgb_to_dc
from ..reconstruction.spz import DECIMATION_METHOD, SplatCloud, export_web_bundle


def _smoothstep(a: float, b: float, x: np.ndarray | float) -> np.ndarray:
    t = np.clip((np.asarray(x, dtype=np.float64) - a) / (b - a), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def _hex_rgb(code: str) -> np.ndarray:
    s = code.lstrip("#")
    return np.array([int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16)], dtype=np.float64) / 255.0


def _normals_to_quats(normals: np.ndarray) -> np.ndarray:
    """Build (N, 4) (w, x, y, z) quaternions aligning local +Z with each surface normal."""
    n = np.asarray(normals, dtype=np.float64)
    norms = np.linalg.norm(n, axis=1, keepdims=True)
    n = np.where(norms > 1e-8, n / np.where(norms > 1e-8, norms, 1.0), np.array([0.0, 1.0, 0.0]))
    # Pick a stable tangent basis (t1, t2, n) -> rotation matrix -> quaternion (w, x, y, z).
    ref = np.where(
        np.abs(n[:, 1:2]) < 0.9,
        np.array([0.0, 1.0, 0.0]),
        np.array([1.0, 0.0, 0.0]),
    )
    t1 = np.cross(ref, n)
    t1 /= np.maximum(np.linalg.norm(t1, axis=1, keepdims=True), 1e-8)
    t2 = np.cross(n, t1)

    # Rotation matrix columns are [t1, t2, n].
    m00, m01, m02 = t1[:, 0], t2[:, 0], n[:, 0]
    m10, m11, m12 = t1[:, 1], t2[:, 1], n[:, 1]
    m20, m21, m22 = t1[:, 2], t2[:, 2], n[:, 2]

    trace = m00 + m11 + m22
    q = np.zeros((len(n), 4), dtype=np.float64)

    c0 = trace > 0.0
    s0 = np.sqrt(np.maximum(trace[c0] + 1.0, 1e-12)) * 2.0
    q[c0, 0] = 0.25 * s0
    q[c0, 1] = (m21[c0] - m12[c0]) / s0
    q[c0, 2] = (m02[c0] - m20[c0]) / s0
    q[c0, 3] = (m10[c0] - m01[c0]) / s0

    c1 = (~c0) & (m00 > m11) & (m00 > m22)
    s1 = np.sqrt(np.maximum(1.0 + m00[c1] - m11[c1] - m22[c1], 1e-12)) * 2.0
    q[c1, 0] = (m21[c1] - m12[c1]) / s1
    q[c1, 1] = 0.25 * s1
    q[c1, 2] = (m01[c1] + m10[c1]) / s1
    q[c1, 3] = (m02[c1] + m20[c1]) / s1

    c2 = (~c0) & (~c1) & (m11 > m22)
    s2 = np.sqrt(np.maximum(1.0 + m11[c2] - m00[c2] - m22[c2], 1e-12)) * 2.0
    q[c2, 0] = (m02[c2] - m20[c2]) / s2
    q[c2, 1] = (m01[c2] + m10[c2]) / s2
    q[c2, 2] = 0.25 * s2
    q[c2, 3] = (m12[c2] + m21[c2]) / s2

    c3 = (~c0) & (~c1) & (~c2)
    s3 = np.sqrt(np.maximum(1.0 + m22[c3] - m00[c3] - m11[c3], 1e-12)) * 2.0
    q[c3, 0] = (m10[c3] - m01[c3]) / s3
    q[c3, 1] = (m02[c3] + m20[c3]) / s3
    q[c3, 2] = (m12[c3] + m21[c3]) / s3
    q[c3, 3] = 0.25 * s3

    q /= np.maximum(np.linalg.norm(q, axis=1, keepdims=True), 1e-12)
    q[q[:, 0] < 0] *= -1.0
    return q.astype(np.float32)


def _studio_shade(
    base_rgb: np.ndarray,
    normals: np.ndarray,
    occlusion: np.ndarray,
    texture: np.ndarray,
    rng: np.random.Generator,
) -> np.ndarray:
    """Apply clean three-point studio softbox lighting + micro-texture."""
    n = normals / np.maximum(np.linalg.norm(normals, axis=1, keepdims=True), 1e-8)
    key = np.array([-0.38, 0.80, 0.46])
    key /= np.linalg.norm(key)
    fill = np.array([0.72, 0.35, -0.58])
    fill /= np.linalg.norm(fill)
    rim = np.array([0.15, 0.52, -0.84])
    rim /= np.linalg.norm(rim)

    lambert_key = np.maximum(0.0, n @ key)
    lambert_fill = np.maximum(0.0, n @ fill)
    lambert_rim = np.maximum(0.0, n @ rim) ** 2.2
    hemi = 0.5 + 0.5 * n[:, 1]

    light = 0.34 + 0.14 * hemi + 0.36 * lambert_key + 0.12 * lambert_fill + 0.04 * lambert_rim
    jitter = 0.986 + 0.028 * rng.random(len(n))
    shade = np.clip(light * occlusion * (1.0 + texture) * jitter, 0.08, 0.98)
    warm = 0.008 * (lambert_key - lambert_fill)
    rgb = base_rgb * shade[:, None]
    rgb[:, 0] += warm
    rgb[:, 2] -= warm * 0.8
    return np.clip(rgb, 0.015, 0.985)


def _half_width(t: np.ndarray) -> np.ndarray:
    along = 0.26 + 0.105 * _smoothstep(0.3, 0.7, t) - 0.036 * np.exp(-(((t - 0.36) / 0.13) ** 2))
    cap = np.power(np.maximum(1.0 - np.power(np.abs(2.0 * t - 1.0), 4.0), 0.0), 0.45)
    return along * cap


def _sole_top(t: np.ndarray) -> np.ndarray:
    return 0.21 - 0.062 * _smoothstep(0.15, 0.85, t)


def _sole_bottom(t: np.ndarray) -> np.ndarray:
    return 0.072 * (_smoothstep(0.72, 1.0, t) ** 2)


_RIDGE_T = np.array([0.0, 0.05, 0.22, 0.40, 0.62, 0.82, 1.0])
_RIDGE_H = np.array([0.70, 0.83, 0.72, 0.79, 0.53, 0.36, 0.27])


def _ridge(t: np.ndarray) -> np.ndarray:
    out = np.full_like(t, _RIDGE_H[-1], dtype=np.float64)
    for i in range(len(_RIDGE_T) - 1, 0, -1):
        t0, t1 = float(_RIDGE_T[i - 1]), float(_RIDGE_T[i])
        h0, h1 = float(_RIDGE_H[i - 1]), float(_RIDGE_H[i])
        mask = t <= t1
        out = np.where(mask, h0 + (h1 - h0) * _smoothstep(t0, t1, t), out)
    return out


def _opening(t: np.ndarray) -> np.ndarray:
    return 0.72 * _smoothstep(0.07, 0.14, t) * (1.0 - _smoothstep(0.34, 0.43, t))


def _inside_drop(u: np.ndarray, v: np.ndarray) -> np.ndarray:
    lower = (v < -0.2) & ((u * u + (v + 0.2) ** 2) < 0.62**2)
    upper_w = 0.62 * np.power(np.maximum(1.0 - (v + 0.2) / 1.2, 0.0), 0.8)
    upper = (v >= -0.2) & (v < 1.0) & (np.abs(u) < upper_w)
    return lower | upper


def build_sneaker_demo(
    point_budget: int = 54_000, seed: int = 41
) -> tuple[SplatCloud, np.ndarray, np.ndarray, np.ndarray, dict[str, Any]]:
    """Build the Trail Runner procedural 3DGS demo with 8 parts and a high-contrast locked badge."""
    rng = np.random.default_rng(seed)
    parts_spec = [
        ("upper", 0, "Upper", "#C8452E", False),
        ("midsole", 1, "Midsole", "#EFECE4", False),
        ("outsole", 2, "Outsole", "#6D4C32", False),
        ("laces", 3, "Laces", "#F5F2EA", False),
        ("tongue", 4, "Tongue", "#AE3824", False),
        ("lining", 5, "Lining", "#36373C", False),
        ("logo", 6, "Logo", "#191C24", True),
        ("heel-tab", 7, "Heel tab", "#222328", False),
    ]
    part_rgb = np.array([_hex_rgb(hex_c) for _, _, _, hex_c, _ in parts_spec], dtype=np.float64)

    def sample_t(count: int) -> np.ndarray:
        out: list[np.ndarray] = []
        collected = 0
        while collected < count:
            cand = rng.random(count * 2)
            keep = rng.random(len(cand)) * 0.37 < (_half_width(cand) + 0.03)
            accepted = cand[keep]
            out.append(accepted)
            collected += len(accepted)
        return np.concatenate(out)[:count]

    pos_list: list[np.ndarray] = []
    nrm_list: list[np.ndarray] = []
    lbl_list: list[np.ndarray] = []
    mem_list: list[np.ndarray] = []
    occ_list: list[np.ndarray] = []
    tex_list: list[np.ndarray] = []
    rad_list: list[np.ndarray] = []

    # 1. Sole wall + sculpted outsole bottom cap.
    sole_n = int(point_budget * 0.25)
    t = sample_t(sole_n)
    side = np.where(rng.random(sole_n) < 0.5, -1.0, 1.0)
    bot = _sole_bottom(t)
    top = _sole_top(t)
    y = bot + (top - bot) * rng.random(sole_n)
    split = bot + (top - bot) * 0.36
    flare = 1.05 + 0.03 * (1.0 - (y - bot) / np.maximum(top - bot, 1e-4))
    w = _half_width(t)
    dw = (_half_width(np.clip(t + 0.004, 0, 1)) - _half_width(np.clip(t - 0.004, 0, 1))) / 0.008
    lbl = np.where(y < split, 2, 1).astype(np.uint8)
    groove = np.where(lbl == 2, -0.10 * (np.sin(t * 145.0) > 0.35), 0.0)
    seam = np.where(np.abs(y - split) < 0.006, 170 + rng.integers(0, 85, sole_n), 255).astype(
        np.uint8
    )
    occ = 0.72 + 0.28 * _smoothstep(0.0, 0.07, y - bot)
    pos_list.append(np.stack([2.0 * t - 1.0, y, side * w * flare], axis=-1))
    nrm_list.append(np.stack([-dw * 0.5, np.full(sole_n, 0.05), side], axis=-1))
    lbl_list.append(lbl)
    mem_list.append(seam)
    occ_list.append(occ)
    tex_list.append(groove)
    rad_list.append(np.full(sole_n, 0.0115))

    # Bottom outsole tread plate so flipping under the shoe looks solid.
    bot_n = int(point_budget * 0.07)
    t_b = sample_t(bot_n)
    z_b = _half_width(t_b) * (2.0 * rng.random(bot_n) - 1.0)
    y_b = _sole_bottom(t_b)
    pos_list.append(np.stack([2.0 * t_b - 1.0, y_b, z_b], axis=-1))
    nrm_list.append(np.tile(np.array([0.0, -1.0, 0.0]), (bot_n, 1)))
    lbl_list.append(np.full(bot_n, 2, dtype=np.uint8))
    mem_list.append(np.full(bot_n, 255, dtype=np.uint8))
    occ_list.append(np.full(bot_n, 0.52))
    tex_list.append(-0.08 * (np.sin(t_b * 120.0) * np.cos(z_b * 45.0) > 0.2))
    rad_list.append(np.full(bot_n, 0.0110))

    # 2. Upper shell with tongue, laces, ankle collar lining, and heel tab.
    upper_raw = int(point_budget * 0.58)
    t_u = sample_t(upper_raw)
    phi = np.pi * rng.random(upper_raw)
    across = np.abs(np.cos(phi))
    op = _opening(t_u)
    keep_u = across >= op
    t_u, phi, across, op = t_u[keep_u], phi[keep_u], across[keep_u], op[keep_u]
    m_u = len(t_u)
    w_u = _half_width(t_u)
    top_u = _sole_top(t_u)
    lift = np.power(np.sin(phi), 0.75)
    z_u = w_u * np.cos(phi)
    r_h = _ridge(t_u)
    y_u = top_u + (r_h - top_u) * lift
    slope = (_ridge(np.clip(t_u + 0.01, 0, 1)) - _ridge(np.clip(t_u - 0.01, 0, 1))) / 0.04
    nrm_u = np.stack([-slope * lift, np.sin(phi), np.cos(phi)], axis=-1)
    nrm_u /= np.maximum(np.linalg.norm(nrm_u, axis=1, keepdims=True), 1e-8)

    lbl_u = np.zeros(m_u, dtype=np.uint8)
    tex_u = 0.045 * np.sin(t_u * 250.0) * np.sin(phi * 86.0)
    raise_u = np.zeros(m_u, dtype=np.float64)
    mem_u = np.full(m_u, 255, dtype=np.uint8)
    occ_u = 0.80 + 0.20 * _smoothstep(0.0, 0.25, lift)
    rad_u = np.full(m_u, 0.0115)

    heel_mask = (t_u < 0.075) & (lift > 0.55)
    lbl_u[heel_mask] = 7
    tex_u[heel_mask] = 0.0

    tongue_zone = (~heel_mask) & (t_u > 0.40) & (t_u < 0.74) & (across < 0.30)
    lace_phase = np.abs(((t_u - 0.43) / 0.05) % 1.0) - 0.5
    lace_mask = (
        tongue_zone & (t_u > 0.43) & (t_u < 0.71) & (np.abs(lace_phase) > 0.31) & (across < 0.26)
    )
    tongue_only = tongue_zone & ~lace_mask
    lbl_u[tongue_only] = 4
    raise_u[tongue_only] = -0.006
    lbl_u[lace_mask] = 3
    tex_u[lace_mask] = 0.04 * np.sin(phi[lace_mask] * 360.0)
    raise_u[lace_mask] = 0.013
    rad_u[lace_mask] = 0.0115

    rim = across - op
    lining_rim = (~heel_mask) & (~tongue_zone) & (op > 0.0) & (rim < 0.055)
    lbl_u[lining_rim] = 5
    tex_u[lining_rim] = 0.0

    # Cut out the badge silhouette so dedicated high-density logo splats sit cleanly.
    u_logo = (t_u - 0.31) / 0.092
    v_logo = (lift - 0.37) / 0.31
    logo_cut = (
        (~heel_mask)
        & (~tongue_zone)
        & (~lining_rim)
        & (np.abs(u_logo) < 1.0)
        & (np.abs(v_logo) < 1.0)
        & _inside_drop(u_logo, v_logo)
    )
    keep_non_logo = ~logo_cut
    pos_u = (np.stack([2.0 * t_u - 1.0, y_u, z_u], axis=-1) + nrm_u * raise_u[:, None])[
        keep_non_logo
    ]
    pos_list.append(pos_u)
    nrm_list.append(nrm_u[keep_non_logo])
    lbl_list.append(lbl_u[keep_non_logo])
    mem_list.append(mem_u[keep_non_logo])
    occ_list.append(occ_u[keep_non_logo])
    tex_list.append(tex_u[keep_non_logo])
    rad_list.append(rad_u[keep_non_logo])

    # Dedicated high-density, two-tone high-contrast locked badge on BOTH sides of the sneaker:
    # dark obsidian outer shield (#191C24) + warm brushed-gold inner teardrop (#E8B949) so it
    # pops unmistakably on every colorway from Chalk white to Obsidian black!
    badge_cand = 6500
    u_b = rng.uniform(-1.0, 1.0, badge_cand)
    v_b = rng.uniform(-1.0, 1.0, badge_cand)
    in_outer = _inside_drop(u_b, v_b)
    u_b, v_b = u_b[in_outer], v_b[in_outer]
    in_inner = _inside_drop(u_b / 0.56, (v_b + 0.05) / 0.56)
    side_b = np.where(rng.random(len(u_b)) < 0.5, 1.0, -1.0)
    t_b_logo = 0.31 + u_b * 0.092
    lift_b = np.clip(0.37 + v_b * 0.31, 0.05, 0.96)
    sin_phi_b = np.power(lift_b, 1.0 / 0.75)
    cos_phi_b = side_b * np.sqrt(np.maximum(1.0 - sin_phi_b * sin_phi_b, 0.0))
    w_bl = _half_width(t_b_logo)
    top_bl = _sole_top(t_b_logo)
    y_bl = top_bl + (_ridge(t_b_logo) - top_bl) * lift_b
    z_bl = w_bl * cos_phi_b
    slope_bl = (
        _ridge(np.clip(t_b_logo + 0.01, 0, 1)) - _ridge(np.clip(t_b_logo - 0.01, 0, 1))
    ) / 0.04
    nrm_bl = np.stack([-slope_bl * lift_b, sin_phi_b, cos_phi_b], axis=-1)
    nrm_bl /= np.maximum(np.linalg.norm(nrm_bl, axis=1, keepdims=True), 1e-8)
    raise_bl = np.where(in_inner, 0.011, 0.007)
    pos_bl = np.stack([2.0 * t_b_logo - 1.0, y_bl, z_bl], axis=-1) + nrm_bl * raise_bl[:, None]
    n_bl = len(pos_bl)
    pos_list.append(pos_bl)
    nrm_list.append(nrm_bl)
    lbl_list.append(np.full(n_bl, 6, dtype=np.uint8))
    mem_list.append(np.full(n_bl, 255, dtype=np.uint8))
    occ_list.append(np.full(n_bl, 0.96))
    tex_list.append(np.zeros(n_bl))
    rad_list.append(np.where(in_inner, 0.0062, 0.0075))
    badge_inner_mask_offset = sum(len(arr) for arr in lbl_list[:-1])
    badge_inner_local = in_inner

    # 3. Inner sock lining + footbed visible through the collar opening.
    in_n = int(point_budget * 0.14)
    t_i = 0.06 + 0.40 * rng.random(in_n)
    w_i = _half_width(t_i) * 0.93
    is_bed = rng.random(in_n) < 0.42
    phi_i = np.pi * rng.random(in_n)
    lift_i = np.power(np.sin(phi_i), 0.75) * 0.96
    top_i = _sole_top(t_i)
    y_i = np.where(is_bed, top_i + 0.015, top_i + (_ridge(t_i) - top_i) * lift_i)
    z_i = np.where(is_bed, w_i * (2.0 * rng.random(in_n) - 1.0), w_i * np.cos(phi_i))
    nrm_i = np.where(
        is_bed[:, None],
        np.array([0.0, 1.0, 0.0]),
        np.stack([np.zeros(in_n), np.full(in_n, -0.3), -np.cos(phi_i)], axis=-1),
    )
    occ_i = np.where(is_bed, 0.48, 0.44 + 0.38 * lift_i)
    pos_list.append(np.stack([2.0 * t_i - 1.0, y_i, z_i], axis=-1))
    nrm_list.append(nrm_i)
    lbl_list.append(np.full(in_n, 5, dtype=np.uint8))
    mem_list.append(np.full(in_n, 255, dtype=np.uint8))
    occ_list.append(occ_i)
    tex_list.append(np.zeros(in_n))
    rad_list.append(np.full(in_n, 0.0108))

    positions = np.concatenate(pos_list, axis=0)
    normals = np.concatenate(nrm_list, axis=0)
    labels = np.concatenate(lbl_list, axis=0)
    membership = np.concatenate(mem_list, axis=0)
    occlusion = np.concatenate(occ_list, axis=0)
    texture = np.concatenate(tex_list, axis=0)
    radii = np.concatenate(rad_list, axis=0)

    # Ground shoe cleanly at y = 0.
    positions[:, 1] -= float(positions[:, 1].min())
    n_total = len(positions)
    base_colors = part_rgb[labels].copy()
    # Paint brushed-gold inner drop inside the obsidian badge so contrast pops on all shades.
    inner_idx = badge_inner_mask_offset + np.flatnonzero(badge_inner_local)
    base_colors[inner_idx] = _hex_rgb("#E8B949")
    rgb = _studio_shade(base_colors, normals, occlusion, texture, rng)
    sh0 = rgb_to_dc(rgb).astype(np.float32)
    quats = _normals_to_quats(normals)
    # Surface-aligned crisp anisotropic Gaussian disks: tight tangent, thin normal.
    scales = np.log(np.stack([radii, radii * 0.96, radii * 0.18], axis=-1)).astype(np.float32)
    opacities = np.full(n_total, 3.6, dtype=np.float32)
    locked = labels == 6

    cloud = SplatCloud(
        means=positions.astype(np.float32),
        scales=scales,
        quats=quats,
        opacities=opacities,
        sh0=sh0,
    )

    alpha = cloud.alpha()
    parts_manifest: list[dict[str, Any]] = []
    for pid, lid, title, _hex, is_lock in parts_spec:
        mask = labels == lid
        part_mem = np.where(mask, membership, 0).astype(np.uint8)
        ref = part_reference_color(sh0, alpha, part_mem)
        parts_manifest.append(
            {
                "id": pid,
                "label": lid,
                "name": title,
                "locked": is_lock,
                "source": "auto",
                "ref_oklab": [round(float(v), 6) for v in ref],
                "gaussian_count": int(mask.sum()),
            }
        )

    def _cw(cid: str, name: str, edits: dict[str, str], concept: bool = True) -> dict[str, Any]:
        first_hex = next(iter(edits.values()), parts_spec[0][3])
        return {
            "id": cid,
            "name": name,
            "is_original": cid == "original",
            "is_concept": concept,
            "spec": {
                "version": 1,
                "parts": {k: {"hex": v} for k, v in edits.items()},
            },
            "swatch_hex": first_hex,
        }

    manifest: dict[str, Any] = {
        "version": 1,
        "id": "sneaker",
        "name": "Trail Runner",
        "category": "footwear",
        "gaussian_count": n_total,
        "files": {"splat": "splat.spz", "parts": "parts.bin"},
        "up_axis": {"min": 0.0, "max": round(float(positions[:, 1].max()), 4)},
        "parts": parts_manifest,
        "colorways": [
            _cw("original", "Terracotta", {}, concept=False),
            _cw(
                "cobalt",
                "Cobalt",
                {
                    "upper": "#1F5696",
                    "tongue": "#174278",
                    "outsole": "#1C2938",
                    "heel-tab": "#F2F2EF",
                },
            ),
            _cw(
                "volt",
                "Volt",
                {
                    "upper": "#C6F135",
                    "tongue": "#A7CF1C",
                    "midsole": "#FFFFFF",
                    "outsole": "#28292D",
                    "laces": "#18191C",
                },
            ),
            _cw(
                "moss",
                "Moss",
                {
                    "upper": "#56754B",
                    "tongue": "#445F3B",
                    "midsole": "#E9E1CE",
                    "outsole": "#82552B",
                },
            ),
            _cw(
                "orchid",
                "Orchid",
                {
                    "upper": "#8C58CE",
                    "tongue": "#7342B5",
                    "outsole": "#F0B4D5",
                    "laces": "#F8F2FF",
                    "heel-tab": "#F0B4D5",
                },
            ),
            _cw(
                "chalk",
                "Chalk",
                {
                    "upper": "#EAE6DE",
                    "tongue": "#DCD7CC",
                    "outsole": "#CFC9BC",
                    "heel-tab": "#B8B1A2",
                    "lining": "#8C8983",
                },
            ),
        ],
    }
    return cloud, labels, membership, locked, manifest


def build_bottle_demo(
    point_budget: int = 42_000, seed: int = 73
) -> tuple[SplatCloud, np.ndarray, np.ndarray, np.ndarray, dict[str, Any]]:
    """Build the Studio Matte Bottle procedural 3DGS demo with 5 parts and locked crest badge."""
    rng = np.random.default_rng(seed)
    parts_spec = [
        ("body", 0, "Body", "#C8452E", False),
        ("grip", 1, "Grip Sleeve", "#292B30", False),
        ("collar", 2, "Collar", "#D6D8DC", False),
        ("cap", 3, "Cap", "#23252A", False),
        ("logo", 4, "Logo", "#191C24", True),
    ]
    part_rgb = np.array([_hex_rgb(hex_c) for _, _, _, hex_c, _ in parts_spec], dtype=np.float64)

    def bottle_radius(y: np.ndarray) -> np.ndarray:
        # Sculpted insulated flask profile (height 0..1.45)
        r = np.full_like(y, 0.34, dtype=np.float64)
        # Soft bottom chamfer
        r = np.where(y < 0.08, 0.28 + 0.06 * _smoothstep(0.0, 0.08, y), r)
        # Slight ribbed silicone grip swell
        grip_band = (y >= 0.14) & (y <= 0.56)
        r = np.where(grip_band, r + 0.011 + 0.004 * np.sin((y - 0.14) * 95.0), r)
        # Shoulder taper to neck
        shoulder = (y > 0.96) & (y <= 1.18)
        r = np.where(shoulder, 0.34 - 0.145 * _smoothstep(0.96, 1.18, y), r)
        # Stainless collar neck
        neck = (y > 1.18) & (y <= 1.26)
        r = np.where(neck, 0.195, r)
        # Matte sport cap
        cap = y > 1.26
        r = np.where(cap, 0.212 - 0.012 * _smoothstep(1.38, 1.45, y), r)
        return r

    pos_list: list[np.ndarray] = []
    nrm_list: list[np.ndarray] = []
    lbl_list: list[np.ndarray] = []
    mem_list: list[np.ndarray] = []
    occ_list: list[np.ndarray] = []
    tex_list: list[np.ndarray] = []
    rad_list: list[np.ndarray] = []

    # Main rotational body shell.
    shell_n = int(point_budget * 0.80)
    y_s = rng.random(shell_n) * 1.45
    theta = rng.random(shell_n) * 2.0 * math.pi
    r_s = bottle_radius(y_s)
    dr = (
        bottle_radius(np.clip(y_s + 0.005, 0, 1.45)) - bottle_radius(np.clip(y_s - 0.005, 0, 1.45))
    ) / 0.01
    x_s = r_s * np.sin(theta)
    z_s = r_s * np.cos(theta)
    nrm_s = np.stack([np.sin(theta), -dr, np.cos(theta)], axis=-1)
    nrm_s /= np.maximum(np.linalg.norm(nrm_s, axis=1, keepdims=True), 1e-8)

    lbl_s = np.zeros(shell_n, dtype=np.uint8)
    tex_s = np.zeros(shell_n, dtype=np.float64)
    occ_s = 0.82 + 0.18 * _smoothstep(0.0, 0.18, y_s)

    grip_m = (y_s >= 0.14) & (y_s <= 0.56)
    collar_m = (y_s > 1.18) & (y_s <= 1.26)
    cap_m = y_s > 1.26
    lbl_s[grip_m] = 1
    tex_s[grip_m] = 0.06 * np.sin((y_s[grip_m] - 0.14) * 95.0)
    lbl_s[collar_m] = 2
    tex_s[collar_m] = 0.05 * np.cos(theta[collar_m] * 2.0)
    lbl_s[cap_m] = 3
    tex_s[cap_m] = 0.03 * np.sin(theta[cap_m] * 36.0)

    # Crisp high-contrast two-tone locked emblem on front (+Z) chest of the bottle:
    # obsidian drop crest with brushed-gold inner drop.
    u_emblem = x_s / 0.115
    v_emblem = (y_s - 0.77) / 0.135
    logo_m = (
        (z_s > 0.24)
        & (np.abs(u_emblem) < 1.0)
        & (np.abs(v_emblem) < 1.0)
        & _inside_drop(u_emblem, v_emblem)
    )
    keep_shell = ~logo_m
    pos_list.append(np.stack([x_s, y_s, z_s], axis=-1)[keep_shell])
    nrm_list.append(nrm_s[keep_shell])
    lbl_list.append(lbl_s[keep_shell])
    mem_list.append(np.full(int(keep_shell.sum()), 255, dtype=np.uint8))
    occ_list.append(occ_s[keep_shell])
    tex_list.append(tex_s[keep_shell])
    rad_list.append(np.full(int(keep_shell.sum()), 0.011))

    # Dedicated high-density locked front crest on bottle.
    b_cand = 4800
    bu = rng.uniform(-1.0, 1.0, b_cand)
    bv = rng.uniform(-1.0, 1.0, b_cand)
    b_in = _inside_drop(bu, bv)
    bu, bv = bu[b_in], bv[b_in]
    b_gold = _inside_drop(bu / 0.54, (bv + 0.04) / 0.54)
    bx = bu * 0.115
    by = 0.77 + bv * 0.135
    br = bottle_radius(by)
    bz = np.sqrt(np.maximum(br * br - bx * bx, 1e-4))
    bnrm = np.stack([bx / br, np.zeros_like(bx), bz / br], axis=-1)
    braise = np.where(b_gold, 0.009, 0.0055)
    bpos = np.stack([bx, by, bz], axis=-1) + bnrm * braise[:, None]
    bottle_badge_offset = sum(len(arr) for arr in lbl_list)
    pos_list.append(bpos)
    nrm_list.append(bnrm)
    lbl_list.append(np.full(len(bpos), 4, dtype=np.uint8))
    mem_list.append(np.full(len(bpos), 255, dtype=np.uint8))
    occ_list.append(np.full(len(bpos), 0.96))
    tex_list.append(np.zeros(len(bpos)))
    rad_list.append(np.where(b_gold, 0.0058, 0.0072))

    # Cap top disk + carry loop arch + base disk.
    top_n = int(point_budget * 0.08)
    rr = np.sqrt(rng.random(top_n)) * 0.20
    th_t = rng.random(top_n) * 2.0 * math.pi
    pos_list.append(np.stack([rr * np.sin(th_t), np.full(top_n, 1.45), rr * np.cos(th_t)], axis=-1))
    nrm_list.append(np.tile(np.array([0.0, 1.0, 0.0]), (top_n, 1)))
    lbl_list.append(np.full(top_n, 3, dtype=np.uint8))
    mem_list.append(np.full(top_n, 255, dtype=np.uint8))
    occ_list.append(np.full(top_n, 0.96))
    tex_list.append(np.zeros(top_n))
    rad_list.append(np.full(top_n, 0.0108))

    # Carry loop handle arch rising above the cap.
    loop_n = int(point_budget * 0.07)
    ang = rng.random(loop_n) * math.pi
    tube = rng.random(loop_n) * 2.0 * math.pi
    r_major, r_minor = 0.145, 0.024
    lx = (r_major + r_minor * np.cos(tube)) * np.cos(ang)
    ly = 1.44 + (r_major + r_minor * np.cos(tube)) * np.sin(ang)
    lz = r_minor * np.sin(tube)
    lnrm = np.stack([np.cos(tube) * np.cos(ang), np.cos(tube) * np.sin(ang), np.sin(tube)], axis=-1)
    pos_list.append(np.stack([lx, ly, lz], axis=-1))
    nrm_list.append(lnrm)
    lbl_list.append(np.full(loop_n, 3, dtype=np.uint8))
    mem_list.append(np.full(loop_n, 255, dtype=np.uint8))
    occ_list.append(np.full(loop_n, 0.92))
    tex_list.append(np.zeros(loop_n))
    rad_list.append(np.full(loop_n, 0.0108))

    base_n = int(point_budget * 0.05)
    rb = np.sqrt(rng.random(base_n)) * 0.28
    th_b = rng.random(base_n) * 2.0 * math.pi
    pos_list.append(np.stack([rb * np.sin(th_b), np.zeros(base_n), rb * np.cos(th_b)], axis=-1))
    nrm_list.append(np.tile(np.array([0.0, -1.0, 0.0]), (base_n, 1)))
    lbl_list.append(np.zeros(base_n, dtype=np.uint8))
    mem_list.append(np.full(base_n, 255, dtype=np.uint8))
    occ_list.append(np.full(base_n, 0.48))
    tex_list.append(np.zeros(base_n))
    rad_list.append(np.full(base_n, 0.0105))

    positions = np.concatenate(pos_list, axis=0)
    normals = np.concatenate(nrm_list, axis=0)
    labels = np.concatenate(lbl_list, axis=0)
    membership = np.concatenate(mem_list, axis=0)
    occlusion = np.concatenate(occ_list, axis=0)
    texture = np.concatenate(tex_list, axis=0)
    radii = np.concatenate(rad_list, axis=0)

    n_total = len(positions)
    b_colors = part_rgb[labels].copy()
    b_colors[bottle_badge_offset + np.flatnonzero(b_gold)] = _hex_rgb("#E8B949")
    rgb = _studio_shade(b_colors, normals, occlusion, texture, rng)
    sh0 = rgb_to_dc(rgb).astype(np.float32)
    quats = _normals_to_quats(normals)
    scales = np.log(np.stack([radii, radii * 0.96, radii * 0.18], axis=-1)).astype(np.float32)
    opacities = np.full(n_total, 3.6, dtype=np.float32)
    locked = labels == 4

    cloud = SplatCloud(
        means=positions.astype(np.float32),
        scales=scales,
        quats=quats,
        opacities=opacities,
        sh0=sh0,
    )

    alpha = cloud.alpha()
    parts_manifest: list[dict[str, Any]] = []
    for pid, lid, title, _hex, is_lock in parts_spec:
        mask = labels == lid
        part_mem = np.where(mask, membership, 0).astype(np.uint8)
        ref = part_reference_color(sh0, alpha, part_mem)
        parts_manifest.append(
            {
                "id": pid,
                "label": lid,
                "name": title,
                "locked": is_lock,
                "source": "auto",
                "ref_oklab": [round(float(v), 6) for v in ref],
                "gaussian_count": int(mask.sum()),
            }
        )

    def _cw(cid: str, name: str, edits: dict[str, str], concept: bool = True) -> dict[str, Any]:
        first_hex = next(iter(edits.values()), parts_spec[0][3])
        return {
            "id": cid,
            "name": name,
            "is_original": cid == "original",
            "is_concept": concept,
            "spec": {"version": 1, "parts": {k: {"hex": v} for k, v in edits.items()}},
            "swatch_hex": first_hex,
        }

    manifest: dict[str, Any] = {
        "version": 1,
        "id": "bottle",
        "name": "Studio Matte Bottle",
        "category": "drinkware",
        "gaussian_count": n_total,
        "files": {"splat": "splat.spz", "parts": "parts.bin"},
        "up_axis": {"min": 0.0, "max": round(float(positions[:, 1].max()), 4)},
        "parts": parts_manifest,
        "colorways": [
            _cw("original", "Terracotta", {}, concept=False),
            _cw("cobalt", "Cobalt", {"body": "#1C4F8A", "grip": "#14263D", "cap": "#1A222C"}),
            _cw("matcha", "Matcha", {"body": "#6A8D57", "grip": "#3A4E31", "cap": "#EDE9DE"}),
            _cw("glacier", "Glacier", {"body": "#7AB0D4", "grip": "#3B566B", "cap": "#F3F4F6"}),
            _cw("sand", "Sand", {"body": "#D9CCB8", "grip": "#9C8D78", "cap": "#33312E"}),
            _cw("obsidian", "Obsidian", {"body": "#24262B", "grip": "#16171B", "cap": "#C8452E"}),
        ],
    }
    return cloud, labels, membership, locked, manifest


def write_demo_catalog(output_root: Path) -> dict[str, Any]:
    """Generate and write pre-baked procedural 3DGS demo products (desktop + mobile-lite)."""
    output_root.mkdir(parents=True, exist_ok=True)
    catalog: list[dict[str, Any]] = []
    specs = (
        ("sneaker", build_sneaker_demo, 22_000),
        ("bottle", build_bottle_demo, 18_000),
    )
    for slug, builder, lite_cap in specs:
        prod_dir = output_root / slug
        prod_dir.mkdir(parents=True, exist_ok=True)
        cloud, labels, membership, locked, manifest = builder()
        bundle = export_web_bundle(
            cloud,
            prod_dir,
            labels=labels,
            membership=membership,
            locked=locked,
            num_parts=len(manifest["parts"]),
            desktop_max=cloud.count,
            lite_max=lite_cap,
            sh_degree=0,
        )
        manifest["source_kind"] = "procedural_3dgs_demo"
        manifest["sh_degree"] = 0
        manifest["decimation_method"] = DECIMATION_METHOD
        manifest["lite_gaussian_count"] = min(cloud.count, lite_cap)
        manifest["files"] = {
            "splat": "splat.spz",
            "splat_lite": "splat.lite.spz",
            "parts": "parts.bin",
            "parts_lite": "parts.lite.bin",
        }
        (prod_dir / "product.json").write_text(
            json.dumps(manifest, indent=2) + "\n", encoding="utf-8"
        )
        catalog.append(
            {
                "id": slug,
                "name": manifest["name"],
                "category": manifest["category"],
                "source_kind": "procedural_3dgs_demo",
                "gaussian_count": cloud.count,
                "lite_gaussian_count": manifest["lite_gaussian_count"],
                "spz_bytes": bundle["desktop_spz"].stat().st_size,
                "spz_lite_bytes": bundle["lite_spz"].stat().st_size,
                "parts_bytes": bundle["desktop_parts"].stat().st_size,
                "parts_lite_bytes": bundle["lite_parts"].stat().st_size,
                "manifest": f"{slug}/product.json",
            }
        )
    (output_root / "catalog.json").write_text(
        json.dumps({"version": 1, "products": catalog}, indent=2) + "\n", encoding="utf-8"
    )
    return {"products": catalog}
