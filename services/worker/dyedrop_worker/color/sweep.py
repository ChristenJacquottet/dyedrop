"""Dye sweep. SPEC.md §11.5."""

from __future__ import annotations

import numpy as np

from .oklab import oklab_to_srgb_clamped

SWEEP_BAND = 0.06
SWEEP_EDGE_LIGHTNESS = 0.06
SWEEP_DURATION_S = 0.9


def ease_in_out_cubic(t: float) -> float:
    return 4 * t**3 if t < 0.5 else 1 - (-2 * t + 2) ** 3 / 2


def dye_sweep_colors(
    lab_a: np.ndarray, lab_b: np.ndarray, height: np.ndarray, edited: np.ndarray, u: np.ndarray
) -> np.ndarray:
    """Display rgb mid-sweep from colorway A (current) to B (next).

    `lab_a`, `lab_b`: (N, 3) OKLab. `height`: (N,) in [0, 1]. `edited`: (N,) bool, True where
    the Gaussian's part differs between A and B. `u`: eased progress, scalar or (N,).
    """
    lab_a = np.asarray(lab_a, dtype=np.float64)
    lab_b = np.asarray(lab_b, dtype=np.float64)
    level = -SWEEP_BAND + np.asarray(u, dtype=np.float64) * (1 + 2 * SWEEP_BAND)
    t = np.clip((np.asarray(height) - (level - SWEEP_BAND)) / (2 * SWEEP_BAND), 0.0, 1.0)
    s = t * t * (3 - 2 * t)
    lab = lab_b + (lab_a - lab_b) * s[..., None]
    edge = 1 - np.abs(2 * s - 1)
    lab[..., 0] += np.where(edited, SWEEP_EDGE_LIGHTNESS * edge, 0.0)
    return oklab_to_srgb_clamped(lab)
