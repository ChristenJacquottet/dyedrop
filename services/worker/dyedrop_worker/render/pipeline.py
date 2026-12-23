"""M3 preset render pipeline (`turntable`, `dye_cycle`, `hero_push`, `grid`) with FFmpeg export."""

from __future__ import annotations

import json
import math
import shutil
import subprocess
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image, ImageDraw

from ..color.oklab import srgb_to_oklab
from ..color.okshift import dc_to_rgb, part_reference_color, recolor_gaussians
from ..color.sweep import dye_sweep_colors, ease_in_out_cubic
from ..reconstruction.parts import read_parts_bin
from ..reconstruction.spz import SplatCloud, load_splat
from .rasterizer import (
    backdrop_rgb_from_srgb,
    look_at_camera,
    rasterize_gaussians,
    render_studio_backdrop,
)

PRESETS = ("turntable", "dye_cycle", "hero_push", "grid")


def hex_to_srgb(hex_color: str) -> np.ndarray:
    clean = hex_color.strip().lstrip("#")
    if len(clean) != 6:
        raise ValueError(f"Expected 6-digit hex color, got {hex_color!r}")
    return (
        np.array([int(clean[0:2], 16), int(clean[2:4], 16), int(clean[4:6], 16)], dtype=np.float64)
        / 255.0
    )


@dataclass(frozen=True)
class RenderConfig:
    splat_path: Path
    out_path: Path
    preset: str = "dye_cycle"
    parts_path: Path | None = None
    spec_path: Path | None = None
    gif_path: Path | None = None
    width: int = 1080
    height: int = 1080
    fps: int = 30
    duration_s: float = 6.0
    backdrop_mode: str = "light"
    use_cuda: bool = True


def _load_manifest(spec_path: Path | None) -> dict[str, Any]:
    if spec_path is None:
        return {"parts": [], "colorways": []}
    return json.loads(spec_path.read_text(encoding="utf-8"))


def _compute_colorway_rgb_lab(
    cloud: SplatCloud,
    labels: np.ndarray,
    membership: np.ndarray,
    locked: np.ndarray,
    parts_meta: list[dict[str, Any]],
    colorway_spec: dict[str, Any],
) -> tuple[np.ndarray, np.ndarray, set[int], np.ndarray | None]:
    """Apply OKShift v1 recoloring to unlocked parts (including higher-order SH desaturation).

    Returns `(rgb, lab, edited_labels, shN_out)`. Locked parts are never altered in either
    DC (`sh0`) or higher-order SH (`shN`). Note: the preview CPU rasterizer evaluates DC
    (`rgb`), while `shN_out` retains properly desaturated higher-order SH for full SH export.
    """
    fdc_out = cloud.sh0.astype(np.float64).copy()
    shn_out = cloud.shN.astype(np.float64).copy() if cloud.shN is not None else None
    alpha = cloud.alpha()
    by_id = {str(p["id"]): p for p in parts_meta}
    edited_labels: set[int] = set()

    part_edits = colorway_spec.get("parts", {})
    for part_id, edit in part_edits.items():
        part = by_id.get(part_id)
        if part is None or bool(part.get("locked", False)):
            continue
        label_id = int(part["label"])
        mask = (labels == label_id) & ~locked
        if not mask.any():
            continue
        if "ref_oklab" in part:
            ref_lab = np.asarray(part["ref_oklab"], dtype=np.float64)
        else:
            part_mem = np.where(mask, membership, 0).astype(np.uint8)
            ref_lab = part_reference_color(cloud.sh0, alpha, part_mem)
        target_hex = edit["hex"] if isinstance(edit, dict) else str(edit)
        target_lab = srgb_to_oklab(hex_to_srgb(target_hex).reshape(1, 3))[0]
        match_l = True
        if isinstance(edit, dict) and edit.get("lightness") == "keep":
            match_l = False
        mem_f = np.where(mask, membership.astype(np.float64) / 255.0, 0.0)
        sub_idx = np.flatnonzero(mask)
        sub_rest = shn_out[sub_idx] if shn_out is not None else None
        recolored_dc, recolored_rest = recolor_gaussians(
            fdc_out[sub_idx],
            sub_rest,
            ref_lab,
            target_lab,
            mem_f[sub_idx],
            match_lightness=match_l,
        )
        fdc_out[sub_idx] = recolored_dc
        if shn_out is not None and recolored_rest is not None:
            shn_out[sub_idx] = recolored_rest
        edited_labels.add(label_id)

    rgb = dc_to_rgb(fdc_out)
    lab = srgb_to_oklab(rgb)
    return rgb, lab, edited_labels, shn_out


def _scene_bounds(cloud: SplatCloud) -> tuple[np.ndarray, float, np.ndarray, tuple[float, float]]:
    """Return `(center, radius, normalized_height, (shadow_rx, shadow_rz))`."""
    pts = cloud.means.astype(np.float64)
    min_pt = np.quantile(pts, 0.01, axis=0)
    max_pt = np.quantile(pts, 0.99, axis=0)
    center = 0.5 * (min_pt + max_pt)
    radius = max(float(np.quantile(np.linalg.norm(pts - center, axis=1), 0.98)), 0.1)
    y_min = float(pts[:, 1].min())
    y_max = float(pts[:, 1].max())
    span = max(y_max - y_min, 1e-6)
    heights = np.clip((pts[:, 1] - y_min) / span, 0.0, 1.0)
    rx = max(float(max_pt[0] - min_pt[0]) * 0.62, 0.25 * radius)
    rz = max(float(max_pt[2] - min_pt[2]) * 0.62, 0.25 * radius)
    return center, radius, heights, (rx, rz)


def _encode_ffmpeg_video(frames_dir: Path, out_path: Path, fps: int) -> None:
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise RuntimeError("ffmpeg is required on PATH to encode video/GIF outputs")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    pattern = str(frames_dir / "frame-%05d.png")
    if out_path.suffix.lower() == ".gif":
        palette = frames_dir / "palette.png"
        subprocess.run(
            [
                ffmpeg,
                "-y",
                "-framerate",
                str(fps),
                "-i",
                pattern,
                "-vf",
                "palettegen=max_colors=128:stats_mode=diff",
                str(palette),
            ],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
        )
        subprocess.run(
            [
                ffmpeg,
                "-y",
                "-framerate",
                str(fps),
                "-i",
                pattern,
                "-i",
                str(palette),
                "-lavfi",
                "paletteuse=dither=sierra2_4a:diff_mode=rectangle",
                "-loop",
                "0",
                str(out_path),
            ],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
        )
    else:
        subprocess.run(
            [
                ffmpeg,
                "-y",
                "-framerate",
                str(fps),
                "-i",
                pattern,
                "-c:v",
                "libx264",
                "-pix_fmt",
                "yuv420p",
                "-crf",
                "18",
                "-preset",
                "medium",
                "-movflags",
                "+faststart",
                str(out_path),
            ],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
        )


def _composite_frame(
    cloud: SplatCloud,
    rgb: np.ndarray,
    eye: np.ndarray,
    target: np.ndarray,
    width: int,
    height: int,
    backdrop_rgb: np.ndarray,
    shadow_center: tuple[float, float],
    shadow_radii: tuple[float, float],
    *,
    fov_deg: float = 32.0,
    use_cuda: bool = True,
) -> Image.Image:
    viewmat, k_mat = look_at_camera(eye, target, width, height, fov_deg=fov_deg)
    bg = render_studio_backdrop(
        width,
        height,
        backdrop_rgb,
        viewmat,
        k_mat,
        shadow_center=shadow_center,
        shadow_radii=shadow_radii,
    )
    fg_rgb, fg_a = rasterize_gaussians(
        cloud,
        rgb,
        viewmat,
        k_mat,
        width,
        height,
        use_cuda=use_cuda,
    )
    comp = fg_a[..., None] * fg_rgb + (1.0 - fg_a[..., None]) * bg
    img_u8 = np.clip(np.rint(comp * 255.0), 0, 255).astype(np.uint8)
    return Image.fromarray(img_u8, mode="RGB")


def render_preset(config: RenderConfig) -> dict[str, Any]:
    """Render a 3DGS product colorway preset (`turntable`, `dye_cycle`, `hero_push`, `grid`)."""
    if config.preset not in PRESETS:
        raise ValueError(f"Unknown render preset: {config.preset!r}; choose from {PRESETS}")

    cloud = load_splat(config.splat_path)
    n = cloud.count
    manifest = _load_manifest(config.spec_path)
    parts_meta: list[dict[str, Any]] = list(manifest.get("parts", []))

    if config.parts_path is not None:
        parts_bin = read_parts_bin(config.parts_path)
        if parts_bin.count != n:
            raise ValueError(
                f"parts.bin count ({parts_bin.count}) does not match splat count ({n})"
            )
        labels = parts_bin.labels
        membership = parts_bin.membership
        locked = parts_bin.locked.copy()
    else:
        labels = np.zeros(n, dtype=np.uint8)
        membership = np.full(n, 255, dtype=np.uint8)
        locked = np.zeros(n, dtype=np.bool_)

    # Enforce manifest lock flags on top of binary lock bitmask so locked parts never shift.
    for part in parts_meta:
        if bool(part.get("locked", False)):
            locked |= labels == int(part["label"])

    colorways: list[dict[str, Any]] = list(manifest.get("colorways", []))
    if not colorways:
        colorways = [
            {
                "id": "original",
                "name": "Original",
                "swatch_hex": "#C8452E",
                "spec": {"version": 1, "parts": {}},
            }
        ]

    # Precompute OKShift RGB, OKLab, edited label sets, and studio backdrop colors per colorway.
    baked: list[dict[str, Any]] = []
    for cw in colorways:
        spec = cw.get("spec", {"version": 1, "parts": {}})
        rgb, lab, edited_set, _shn_out = _compute_colorway_rgb_lab(
            cloud, labels, membership, locked, parts_meta, spec
        )
        swatch_hex = str(cw.get("swatch_hex", "#C8452E"))
        bg_rgb = backdrop_rgb_from_srgb(hex_to_srgb(swatch_hex), mode=config.backdrop_mode)
        baked.append(
            {
                "id": str(cw.get("id", f"cw-{len(baked)}")),
                "name": str(cw.get("name", f"Colorway {len(baked) + 1}")),
                "swatch_hex": swatch_hex,
                "rgb": rgb,
                "lab": lab,
                "edited_set": edited_set,
                "backdrop": bg_rgb,
            }
        )

    center, radius, heights, shadow_radii = _scene_bounds(cloud)
    shadow_center = (float(center[0]), float(center[2]))
    base_fov = 31.0
    half_fov = math.radians(base_fov * 0.5)
    aspect = config.width / max(config.height, 1)
    min_half = min(half_fov, math.atan(math.tan(half_fov) * aspect))
    orbit_dist = (radius * 1.28) / max(math.sin(min_half), 0.1)

    if config.preset == "grid":
        cols = min(len(baked), 3) if len(baked) <= 3 else (2 if len(baked) == 4 else 3)
        rows = math.ceil(len(baked) / cols)
        tile_w = max(config.width // cols, 64)
        tile_h = max(config.height // rows, 64)
        sheet = Image.new("RGB", (tile_w * cols, tile_h * rows), color=(240, 240, 238))
        az = math.radians(34.0)
        el = math.radians(17.0)
        eye = center + np.array(
            [
                orbit_dist * math.cos(el) * math.sin(az),
                orbit_dist * math.sin(el),
                orbit_dist * math.cos(el) * math.cos(az),
            ]
        )
        draw = ImageDraw.Draw(sheet)
        for idx, item in enumerate(baked):
            tile = _composite_frame(
                cloud,
                item["rgb"],
                eye,
                center,
                tile_w,
                tile_h,
                item["backdrop"],
                shadow_center,
                shadow_radii,
                fov_deg=base_fov,
                use_cuda=config.use_cuda,
            )
            r_idx, c_idx = divmod(idx, cols)
            x0, y0 = c_idx * tile_w, r_idx * tile_h
            sheet.paste(tile, (x0, y0))
            # Subtle pill label + color dot in the lower-left corner of each tile.
            swatch_u8 = tuple(int(round(v * 255)) for v in hex_to_srgb(item["swatch_hex"]))
            pad = max(12, tile_w // 28)
            dot_r = max(6, tile_w // 64)
            draw.ellipse(
                (x0 + pad, y0 + tile_h - pad - 2 * dot_r, x0 + pad + 2 * dot_r, y0 + tile_h - pad),
                fill=swatch_u8,
                outline=(40, 40, 44),
            )
            draw.text(
                (x0 + pad + 2 * dot_r + 8, y0 + tile_h - pad - 2 * dot_r),
                item["name"],
                fill=(32, 34, 38),
            )
        config.out_path.parent.mkdir(parents=True, exist_ok=True)
        sheet.save(config.out_path)
        return {
            "preset": "grid",
            "out": str(config.out_path),
            "frames": 1,
            "colorways": [item["id"] for item in baked],
            "width": sheet.width,
            "height": sheet.height,
        }

    total_frames = max(int(round(config.fps * config.duration_s)), 2)
    num_cw = len(baked)
    with tempfile.TemporaryDirectory(prefix="dyedrop-render-") as tmp:
        frames_dir = Path(tmp)
        for f_idx in range(total_frames):
            frac = f_idx / total_frames
            if config.preset == "hero_push":
                # Smooth three-quarter arc + gentle dolly push-in.
                az = math.radians(22.0 + 38.0 * math.sin(frac * math.pi))
                el = math.radians(15.0 + 5.0 * math.sin(frac * 2.0 * math.pi))
                dist = orbit_dist * (1.06 - 0.16 * ease_in_out_cubic(min(frac * 1.15, 1.0)))
            else:
                # Seamless 360° turntable loop starting from a flattering front 3/4 view.
                az = math.radians(32.0) + frac * 2.0 * math.pi
                el = math.radians(16.0 + 3.0 * math.sin(frac * 2.0 * math.pi))
                dist = orbit_dist

            eye = center + np.array(
                [
                    dist * math.cos(el) * math.sin(az),
                    dist * math.sin(el),
                    dist * math.cos(el) * math.cos(az),
                ]
            )

            if config.preset == "turntable" or num_cw == 1:
                frame_rgb = baked[0]["rgb"]
                frame_bg = baked[0]["backdrop"]
            else:
                # Divide timeline evenly across colorways; hold 48% then sweep smoothly over 52%.
                pos = frac * num_cw
                seg = int(math.floor(pos)) % num_cw
                next_seg = (seg + 1) % num_cw
                local_t = pos - math.floor(pos)
                hold = 0.44
                cw_a = baked[seg]
                cw_b = baked[next_seg]
                if local_t <= hold:
                    frame_rgb = cw_a["rgb"]
                    frame_bg = cw_a["backdrop"]
                else:
                    sweep_t = (local_t - hold) / (1.0 - hold)
                    u = ease_in_out_cubic(min(max(sweep_t, 0.0), 1.0))
                    edited_union = cw_a["edited_set"] | cw_b["edited_set"]
                    edited_mask = np.isin(labels, list(edited_union)) & ~locked
                    frame_rgb = dye_sweep_colors(
                        cw_a["lab"], cw_b["lab"], heights, edited_mask, np.asarray(u)
                    )
                    frame_bg = cw_a["backdrop"] * (1.0 - u) + cw_b["backdrop"] * u

            img = _composite_frame(
                cloud,
                frame_rgb,
                eye,
                center,
                config.width,
                config.height,
                frame_bg,
                shadow_center,
                shadow_radii,
                fov_deg=base_fov,
                use_cuda=config.use_cuda,
            )
            img.save(frames_dir / f"frame-{f_idx:05d}.png")

        _encode_ffmpeg_video(frames_dir, config.out_path, config.fps)
        outputs = [str(config.out_path)]
        if config.gif_path is not None:
            _encode_ffmpeg_video(frames_dir, config.gif_path, min(config.fps, 20))
            outputs.append(str(config.gif_path))

    return {
        "preset": config.preset,
        "outputs": outputs,
        "frames": total_frames,
        "fps": config.fps,
        "width": config.width,
        "height": config.height,
        "colorways": [item["id"] for item in baked],
        "gaussians": n,
    }
