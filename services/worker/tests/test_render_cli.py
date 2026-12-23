from __future__ import annotations

import json
import shutil
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

from dyedrop_worker.cli import main
from dyedrop_worker.color.sweep import dye_sweep_colors
from dyedrop_worker.reconstruction.spz import SplatCloud
from dyedrop_worker.render.demo_assets import build_bottle_demo, write_demo_catalog
from dyedrop_worker.render.pipeline import RenderConfig, _compute_colorway_rgb_lab, render_preset


def test_colorway_recolor_respects_locked_logo_and_desaturates_nonzero_sh():
    cloud, labels, membership, locked, manifest = build_bottle_demo(point_budget=2500, seed=11)
    rng = np.random.default_rng(17)
    # Attach nonzero higher-order SH coefficients to verify SH desaturation & lock preservation.
    sh_n = rng.uniform(-0.25, 0.25, (cloud.count, 15, 3)).astype(np.float32)
    cloud_sh = SplatCloud(
        means=cloud.means,
        scales=cloud.scales,
        quats=cloud.quats,
        opacities=cloud.opacities,
        sh0=cloud.sh0,
        shN=sh_n,
    )
    orig_rgb, orig_lab, _, orig_shn = _compute_colorway_rgb_lab(
        cloud_sh, labels, membership, locked, manifest["parts"], {"version": 1, "parts": {}}
    )
    cobalt_spec = next(c["spec"] for c in manifest["colorways"] if c["id"] == "cobalt")
    # Even if a colorway spec attempts to edit the locked logo part, it must remain untouched.
    tampered = {
        "version": 1,
        "parts": {**cobalt_spec["parts"], "logo": {"hex": "#00FF00"}},
    }
    cobalt_rgb, cobalt_lab, edited, cobalt_shn = _compute_colorway_rgb_lab(
        cloud_sh, labels, membership, locked, manifest["parts"], tampered
    )
    logo_label = next(p["label"] for p in manifest["parts"] if p["id"] == "logo")
    body_label = next(p["label"] for p in manifest["parts"] if p["id"] == "body")
    assert logo_label not in edited
    assert body_label in edited
    assert np.allclose(cobalt_rgb[locked], orig_rgb[locked], atol=1e-7)
    assert orig_shn is not None and cobalt_shn is not None
    # Locked logo higher-order SH must remain completely untouched.
    assert np.allclose(cobalt_shn[locked], orig_shn[locked], atol=1e-7)
    # Unlocked edited body higher-order SH must desaturate toward channel mean (SH_DESATURATE=0.8).
    body_mask = labels == body_label
    orig_chroma_spread = float(np.std(orig_shn[body_mask], axis=-1).mean())
    new_chroma_spread = float(np.std(cobalt_shn[body_mask], axis=-1).mean())
    assert new_chroma_spread < orig_chroma_spread * 0.25
    # Body DC must shift hue toward cobalt blue.
    assert float(cobalt_rgb[body_mask, 2].mean()) > float(orig_rgb[body_mask, 2].mean()) + 0.15
    # Across every dye-sweep progress step u in [0, 1], locked logo splats stay identical!
    heights = np.linspace(0.0, 1.0, cloud.count)
    edited_mask = np.isin(labels, list(edited)) & ~locked
    for u in (0.0, 0.25, 0.5, 0.75, 1.0):
        frame_rgb = dye_sweep_colors(orig_lab, cobalt_lab, heights, edited_mask, np.asarray(u))
        assert np.allclose(frame_rgb[locked], orig_rgb[locked], atol=1e-6)


def test_render_grid_and_dye_cycle_cli_end_to_end(tmp_path: Path, capsys):
    demo_dir = tmp_path / "demos"
    catalog = write_demo_catalog(demo_dir)
    assert len(catalog["products"]) == 2
    bottle_dir = demo_dir / "bottle"
    assert (bottle_dir / "splat.spz").is_file()
    assert (bottle_dir / "parts.bin").is_file()
    assert (bottle_dir / "product.json").is_file()

    # Fast grid preset (CPU rasterizer, no ffmpeg needed).
    grid_path = tmp_path / "grid.png"
    res = render_preset(
        RenderConfig(
            splat_path=bottle_dir / "splat.spz",
            parts_path=bottle_dir / "parts.bin",
            spec_path=bottle_dir / "product.json",
            preset="grid",
            out_path=grid_path,
            width=360,
            height=240,
            use_cuda=False,
        )
    )
    assert res["preset"] == "grid"
    assert grid_path.is_file()
    img = Image.open(grid_path)
    assert img.width >= 300 and img.height >= 200
    arr = np.asarray(img)
    # Image must have rich non-uniform content (not blank/black).
    assert float(arr.std()) > 15.0

    if shutil.which("ffmpeg") is None:
        pytest.skip("ffmpeg not available for MP4/GIF encoding check")

    mp4_path = tmp_path / "dye_cycle.mp4"
    gif_path = tmp_path / "dye_cycle.gif"
    exit_code = main(
        [
            "render",
            "--splat",
            str(bottle_dir / "splat.spz"),
            "--parts",
            str(bottle_dir / "parts.bin"),
            "--spec",
            str(bottle_dir / "product.json"),
            "--preset",
            "dye_cycle",
            "--out",
            str(mp4_path),
            "--gif",
            str(gif_path),
            "--width",
            "160",
            "--height",
            "160",
            "--fps",
            "8",
            "--duration",
            "1.0",
            "--cpu",
        ]
    )
    assert exit_code == 0
    payload = json.loads(capsys.readouterr().out)
    assert payload["preset"] == "dye_cycle"
    assert payload["frames"] == 8
    assert mp4_path.is_file() and mp4_path.stat().st_size > 1000
    assert gif_path.is_file() and gif_path.stat().st_size > 1000
