"""The Python engine must reproduce the checked-in fixture the TypeScript engine is tested on."""

import json
from pathlib import Path

import numpy as np
import pytest

from dyedrop_worker.cli import PARITY_FIXTURE
from dyedrop_worker.color import (
    dye_sweep_colors,
    part_reference_color,
    recolor_gaussians,
    rgb_to_dc,
    srgb_to_oklab,
)
from dyedrop_worker.color.parity import build_fixture


@pytest.fixture(scope="module")
def fixture() -> dict:
    return json.loads(Path(PARITY_FIXTURE).read_text(encoding="utf-8"))


def test_fixture_is_fresh_and_has_required_coverage(fixture):
    assert len(fixture["recolor"]["rows"]) >= 10_000
    assert len(fixture["sweep"]["rows"]) >= 10_000
    assert fixture == build_fixture()


def test_oklab(fixture):
    rows = np.array(fixture["oklab"]["rows"])
    assert np.abs(srgb_to_oklab(rows[:, :3]) - rows[:, 3:6]).max() < fixture["tolerance"]


def test_recolor(fixture):
    r = np.array(fixture["recolor"]["rows"])
    fdc, rest = recolor_gaussians(
        r[:, 0:3], r[:, None, 3:6], r[:, 6:9], r[:, 9:12], r[:, 12], r[:, 13] == 1
    )
    assert np.abs(fdc - r[:, 14:17]).max() < fixture["tolerance"]
    assert np.abs(rest[:, 0, :] - r[:, 17:20]).max() < fixture["tolerance"]


def test_sweep(fixture):
    r = np.array(fixture["sweep"]["rows"])
    out = dye_sweep_colors(r[:, 0:3], r[:, 3:6], r[:, 6], r[:, 8] == 1, r[:, 7])
    assert np.abs(out - r[:, 9:12]).max() < fixture["tolerance"]


def test_reference_color(fixture):
    for case in fixture["reference"]["cases"]:
        fdc = np.array(case["fdc"]).reshape(-1, 3)
        out = part_reference_color(fdc, np.array(case["opacity"]), np.array(case["membership"]))
        assert np.abs(out - case["out"]).max() < fixture["tolerance"]


def test_flat_part_lands_on_target():
    target = srgb_to_oklab(np.array([0.11, 0.306, 0.502]))
    ref = srgb_to_oklab(np.array([0.8, 0.2, 0.2]))
    fdc = rgb_to_dc(np.array([[0.8, 0.2, 0.2]]))
    out, _ = recolor_gaussians(fdc, None, ref, target, np.array([1.0]))
    assert np.abs(out - rgb_to_dc(np.array([0.11, 0.306, 0.502]))).max() < 1e-3
