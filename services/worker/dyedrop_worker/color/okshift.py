"""OKShift v1: shading-preserving recolor of Gaussian colors. SPEC.md §11.3–11.4."""

from __future__ import annotations

import numpy as np

from .oklab import oklab_to_srgb_gamut_clipped, srgb_to_oklab

SH_C0 = 0.28209479177387814
K_TEX = 0.25
SH_DESATURATE = 0.8


def dc_to_rgb(fdc: np.ndarray) -> np.ndarray:
    return np.clip(0.5 + SH_C0 * np.asarray(fdc, dtype=np.float64), 0.0, 1.0)


def rgb_to_dc(rgb: np.ndarray) -> np.ndarray:
    return (np.asarray(rgb, dtype=np.float64) - 0.5) / SH_C0


def recolor_rgb(
    rgb: np.ndarray, ref: np.ndarray, target: np.ndarray, match_lightness: np.ndarray | bool
) -> np.ndarray:
    """Full-strength recolor of display colors (membership 1).

    `rgb` is (N, 3). `ref` and `target` are OKLab, (3,) or (N, 3). `match_lightness` is a
    bool or an (N,) bool array: True is lightness mode "match", False is "keep".
    """
    c = srgb_to_oklab(rgb)
    ref = np.broadcast_to(np.asarray(ref, dtype=np.float64), c.shape)
    target = np.broadcast_to(np.asarray(target, dtype=np.float64), c.shape)
    ratio = np.clip(c[..., 0] / np.maximum(ref[..., 0], 0.08), 0.4, 1.6)
    matched = np.clip(target[..., 0] * ratio, 0.0, 1.0)
    lightness = np.where(match_lightness, matched, c[..., 0])
    shade = np.clip(lightness / np.maximum(target[..., 0], 0.05), 0.5, 1.2)
    out = np.empty_like(c)
    out[..., 0] = lightness
    out[..., 1] = target[..., 1] * shade + (c[..., 1] - ref[..., 1]) * K_TEX
    out[..., 2] = target[..., 2] * shade + (c[..., 2] - ref[..., 2]) * K_TEX
    return oklab_to_srgb_gamut_clipped(out)


def recolor_gaussians(
    fdc: np.ndarray,
    rest: np.ndarray | None,
    ref: np.ndarray,
    target: np.ndarray,
    membership: np.ndarray,
    match_lightness: np.ndarray | bool = True,
) -> tuple[np.ndarray, np.ndarray | None]:
    """Recolor Gaussians of one edited part.

    `fdc` is (N, 3) DC coefficients, `rest` is (N, K, 3) higher-order SH or None,
    `membership` is (N,) in [0, 1]. Returns new `(fdc, rest)`.
    """
    fdc = np.asarray(fdc, dtype=np.float64)
    m = np.asarray(membership, dtype=np.float64)[..., None]
    recolored = rgb_to_dc(recolor_rgb(dc_to_rgb(fdc), ref, target, match_lightness))
    fdc_out = fdc + (recolored - fdc) * m
    if rest is None:
        return fdc_out, None
    rest = np.asarray(rest, dtype=np.float64)
    grey = rest.mean(axis=-1, keepdims=True)
    rest_out = rest + (grey - rest) * (SH_DESATURATE * m[..., None])
    return fdc_out, rest_out


def weighted_median(values: np.ndarray, weights: np.ndarray) -> float:
    """Smallest value whose cumulative weight reaches half the total weight."""
    order = np.argsort(values, kind="stable")
    cumulative = np.cumsum(np.asarray(weights, dtype=np.float64)[order])
    index = int(np.searchsorted(cumulative, cumulative[-1] / 2, side="left"))
    return float(np.asarray(values)[order][min(index, len(order) - 1)])


def part_reference_color(
    fdc: np.ndarray, opacity: np.ndarray | None, membership_u8: np.ndarray
) -> np.ndarray:
    """Reference color of one part (§11.3) from that part's Gaussians.

    Opacity-weighted median of L, a and b separately, over Gaussians with membership
    ≥ 128/255 and opacity ≥ 0.1.
    """
    fdc = np.asarray(fdc, dtype=np.float64)
    weights = np.ones(len(fdc)) if opacity is None else np.asarray(opacity, dtype=np.float64)
    keep = (np.asarray(membership_u8) >= 128) & (weights >= 0.1)
    if not keep.any():
        return np.array([0.5, 0.0, 0.0])
    lab = srgb_to_oklab(dc_to_rgb(fdc[keep]))
    return np.array([weighted_median(lab[:, k], weights[keep]) for k in range(3)])
