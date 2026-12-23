"""OKLab conversions (Björn Ottosson's constants) and gamut clipping. SPEC.md §11.1.

All functions take and return float64 arrays whose last axis has length 3.
"""

from __future__ import annotations

import numpy as np

_RGB_TO_LMS = np.array(
    [
        [0.4122214708, 0.5363325363, 0.0514459929],
        [0.2119034982, 0.6806995451, 0.1073969566],
        [0.0883024619, 0.2817188376, 0.6299787005],
    ]
)
_LMS_TO_LAB = np.array(
    [
        [0.2104542553, 0.7936177850, -0.0040720468],
        [1.9779984951, -2.4285922050, 0.4505937099],
        [0.0259040371, 0.7827717662, -0.8086757660],
    ]
)
_LAB_TO_LMS = np.array(
    [
        [1.0, 0.3963377774, 0.2158037573],
        [1.0, -0.1055613458, -0.0638541728],
        [1.0, -0.0894841775, -1.2914855480],
    ]
)
_LMS_TO_RGB = np.array(
    [
        [4.0767416621, -3.3077115913, 0.2309699292],
        [-1.2684380046, 2.6097574011, -0.3413193965],
        [-0.0041960863, -0.7034186147, 1.7076147010],
    ]
)

_GAMUT_EPS = 1e-6
_GAMUT_STEPS = 12


def srgb_to_linear(c: np.ndarray) -> np.ndarray:
    c = np.asarray(c, dtype=np.float64)
    return np.where(c <= 0.04045, c / 12.92, ((np.maximum(c, 0.0) + 0.055) / 1.055) ** 2.4)


def linear_to_srgb(c: np.ndarray) -> np.ndarray:
    c = np.asarray(c, dtype=np.float64)
    return np.where(c <= 0.0031308, 12.92 * c, 1.055 * np.maximum(c, 0.0) ** (1 / 2.4) - 0.055)


def linear_to_oklab(rgb: np.ndarray) -> np.ndarray:
    return np.cbrt(np.asarray(rgb, dtype=np.float64) @ _RGB_TO_LMS.T) @ _LMS_TO_LAB.T


def oklab_to_linear(lab: np.ndarray) -> np.ndarray:
    return (np.asarray(lab, dtype=np.float64) @ _LAB_TO_LMS.T) ** 3 @ _LMS_TO_RGB.T


def srgb_to_oklab(rgb: np.ndarray) -> np.ndarray:
    """sRGB-encoded [0,1] to OKLab."""
    return linear_to_oklab(srgb_to_linear(rgb))


def oklab_to_srgb_clamped(lab: np.ndarray) -> np.ndarray:
    """OKLab to sRGB-encoded, each channel clamped to [0,1]."""
    return linear_to_srgb(np.clip(oklab_to_linear(lab), 0.0, 1.0))


def _in_gamut(lab: np.ndarray) -> np.ndarray:
    rgb = oklab_to_linear(lab)
    return np.all((rgb >= -_GAMUT_EPS) & (rgb <= 1 + _GAMUT_EPS), axis=-1)


def oklab_to_srgb_gamut_clipped(lab: np.ndarray) -> np.ndarray:
    """OKLab to sRGB, reducing chroma toward (L, 0, 0) by 12-step bisection until it fits."""
    lab = np.asarray(lab, dtype=np.float64)
    fits = _in_gamut(lab)
    lo = np.zeros(lab.shape[:-1])
    hi = np.ones(lab.shape[:-1])
    scaled = lab.copy()
    for _ in range(_GAMUT_STEPS):
        mid = (lo + hi) / 2
        scaled[..., 1] = lab[..., 1] * mid
        scaled[..., 2] = lab[..., 2] * mid
        ok = _in_gamut(scaled)
        lo = np.where(ok, mid, lo)
        hi = np.where(ok, hi, mid)
    scale = np.where(fits, 1.0, lo)
    scaled[..., 1] = lab[..., 1] * scale
    scaled[..., 2] = lab[..., 2] * scale
    return oklab_to_srgb_clamped(scaled)


def hex_to_oklab(hex_color: str) -> np.ndarray:
    if len(hex_color) != 7 or hex_color[0] != "#":
        raise ValueError(f"Invalid hex color: {hex_color}")
    n = int(hex_color[1:], 16)
    rgb = np.array([(n >> 16) & 255, (n >> 8) & 255, n & 255], dtype=np.float64) / 255
    return srgb_to_oklab(rgb)
