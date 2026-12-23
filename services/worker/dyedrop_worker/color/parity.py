"""Writes the parity fixture shared with the TypeScript engine (SPEC.md §11.6).

The fixture stores explicit inputs and this engine's outputs, so any third
implementation (a shader, another language) can be checked against the same file.
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np

from .oklab import srgb_to_oklab
from .okshift import part_reference_color, recolor_gaussians
from .sweep import dye_sweep_colors

TOLERANCE = 1e-3
N_OKLAB = 300
N_RECOLOR = 10_000
N_SWEEP = 10_000
N_REFERENCE = 8


def _rows(*columns: np.ndarray) -> list[list[float]]:
    stacked = np.column_stack([np.asarray(c, dtype=np.float64) for c in columns])
    return [[round(float(x), 7) for x in row] for row in stacked]


def _random_oklab(rng: np.random.Generator, n: int) -> np.ndarray:
    return srgb_to_oklab(rng.random((n, 3)))


def build_fixture(seed: int = 20261110) -> dict:
    rng = np.random.default_rng(seed)

    rgb = np.round(rng.random((N_OKLAB, 3)), 6)
    rgb[:4] = [[0.0, 0.0, 0.0], [1.0, 1.0, 1.0], [1.0, 0.0, 0.0], [0.04045, 0.0031308, 0.5]]
    oklab = _rows(rgb, srgb_to_oklab(rgb))

    # DC coefficients deliberately overshoot the displayable range a little, as trained
    # splats do, so the clamp in dc_to_rgb is exercised.
    fdc = np.round(rng.uniform(-2.0, 2.0, (N_RECOLOR, 3)), 6)
    rest = np.round(rng.uniform(-0.3, 0.3, (N_RECOLOR, 3)), 6)
    ref = np.round(_random_oklab(rng, N_RECOLOR), 6)
    target = np.round(_random_oklab(rng, N_RECOLOR), 6)
    membership = np.round(rng.random(N_RECOLOR), 6)
    match = rng.random(N_RECOLOR) < 0.7
    # Edge cases: black, white and saturated targets, tiny reference lightness, hard memberships.
    target[0] = np.round(srgb_to_oklab(np.array([0.0, 0.0, 0.0])), 6)
    target[1] = np.round(srgb_to_oklab(np.array([1.0, 1.0, 1.0])), 6)
    target[2] = np.round(srgb_to_oklab(np.array([0.0, 0.0, 1.0])), 6)
    ref[3] = [0.01, 0.0, 0.0]
    membership[:8] = [1, 1, 1, 1, 0, 1, 0, 1]
    fdc_out, rest_out = recolor_gaussians(fdc, rest[:, None, :], ref, target, membership, match)
    assert rest_out is not None
    recolor = _rows(fdc, rest, ref, target, membership, match, fdc_out, rest_out[:, 0, :])

    lab_a = np.round(_random_oklab(rng, N_SWEEP), 6)
    lab_b = np.round(_random_oklab(rng, N_SWEEP), 6)
    height = np.round(rng.random(N_SWEEP), 6)
    u = np.round(rng.random(N_SWEEP), 6)
    # Half the rows sit inside the dye band, where the interesting math happens.
    near = rng.random(N_SWEEP) < 0.5
    level = -0.06 + u * 1.12
    height = np.where(
        near, np.clip(np.round(level + rng.uniform(-0.06, 0.06, N_SWEEP), 6), 0, 1), height
    )
    u[:2] = [0.0, 1.0]
    edited = rng.random(N_SWEEP) < 0.6
    sweep = _rows(
        lab_a, lab_b, height, u, edited, dye_sweep_colors(lab_a, lab_b, height, edited, u)
    )

    cases = []
    for _ in range(N_REFERENCE):
        n = int(rng.integers(5, 40))
        part_fdc = np.round(rng.uniform(-1.6, 1.6, (n, 3)), 6)
        opacity = np.round(rng.random(n), 6)
        member = rng.integers(0, 256, n)
        cases.append(
            {
                "fdc": [float(x) for x in part_fdc.reshape(-1)],
                "opacity": [float(x) for x in opacity],
                "membership": [int(x) for x in member],
                "out": [
                    round(float(x), 7) for x in part_reference_color(part_fdc, opacity, member)
                ],
            }
        )

    return {
        "version": 1,
        "engine": "okshift-v1",
        "seed": seed,
        "tolerance": TOLERANCE,
        "oklab": {"columns": ["r", "g", "b", "L", "a", "b_"], "rows": oklab},
        "recolor": {
            "columns": [
                *(
                    [
                        "dc0",
                        "dc1",
                        "dc2",
                        "rest0",
                        "rest1",
                        "rest2",
                        "refL",
                        "refa",
                        "refb",
                        "tL",
                        "ta",
                        "tb",
                    ]
                ),
                "membership",
                "match",
                *(["out_dc0", "out_dc1", "out_dc2", "out_rest0", "out_rest1", "out_rest2"]),
            ],
            "rows": recolor,
        },
        "sweep": {
            "columns": [
                "aL",
                "aa",
                "ab",
                "bL",
                "ba",
                "bb",
                "height",
                "u",
                "edited",
                "out_r",
                "out_g",
                "out_b",
            ],
            "rows": sweep,
        },
        "reference": {"cases": cases},
    }


def write_fixture(path: Path) -> None:
    text = json.dumps(build_fixture(), separators=(",", ":"))
    # One row per line keeps diffs readable without the size of full indentation.
    text = text.replace("],[", "],\n[").replace('{"fdc"', '\n{"fdc"')
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text + "\n", encoding="utf-8", newline="\n")
