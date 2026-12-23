"""Initial warning calibration; quality failures remain separate acceptance gates."""

import math

import numpy as np

from ..errors import StageError

RUNTIME_PSNR_THRESHOLD = 20.0


def quality_core(mask: np.ndarray) -> tuple[np.ndarray, int]:
    """Score an interior independent of predicted opacity, excluding mask rims.

    Eight pixels at 1000 px long side remove the 3 px training dilation plus
    boundary uncertainty. Scale up with resolution; never silently use the rim
    when a thin or fragmented mask has no measurable interior.
    """
    radius = max(8, math.ceil(max(mask.shape) * 8 / 1000))
    core = mask.astype(bool).copy()
    for _ in range(radius):
        padded = np.pad(core, 1, constant_values=False)
        core &= padded[:-2, 1:-1] & padded[2:, 1:-1] & padded[1:-1, :-2] & padded[1:-1, 2:]
    if core.sum() < max(64, mask.sum() * 0.05):
        raise StageError("E_MASK_FAILED", "Product mask has too little reliable quality interior")
    return core, radius


def require_reconstruction_quality(metrics: dict) -> None:
    score = metrics["quality_psnr"]
    if not math.isfinite(score) or score < RUNTIME_PSNR_THRESHOLD:
        raise StageError("E_TRAIN_DIVERGED", f"Held-out interior PSNR {score:.2f} dB")


# Matte fixtures measured 0.0283 / 0.0420; glossy stress fixture 0.0586.
# This is a warning heuristic calibrated on three fixtures, not a classifier.
SHINY_THRESHOLD = 0.05


def surface_quality(ratio: float) -> dict:
    if not math.isfinite(ratio) or ratio < 0:
        raise ValueError("Invalid SH-energy measurement")
    return {
        "higher_sh_to_dc": ratio,
        "shininess_threshold": SHINY_THRESHOLD,
        "shininess_calibration": "initial two matte fixtures and one glossy stress fixture",
        "warnings": ["W_SHINY"] if ratio > SHINY_THRESHOLD else [],
    }
