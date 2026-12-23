"""Validate video, normalize color, and select sharp frames across the timeline."""

from __future__ import annotations

import json
import math
import subprocess
from fractions import Fraction
from pathlib import Path

import numpy as np
from PIL import Image

from ..errors import StageError
from ..profiles import Profile
from .files import command, write_json


def laplacian_variance(pixels: np.ndarray) -> float:
    padded = np.pad(pixels.astype(np.float32), 1, mode="symmetric")
    laplacian = (
        padded[:-2, 1:-1]
        + padded[2:, 1:-1]
        + padded[1:-1, :-2]
        + padded[1:-1, 2:]
        - 4 * padded[1:-1, 1:-1]
    )
    return float(np.var(laplacian))


def validate_probe(probe: dict) -> dict:
    streams = [stream for stream in probe.get("streams", []) if stream.get("codec_type") == "video"]
    if not streams:
        raise StageError("E_VIDEO_INVALID", "No video stream")
    video = streams[0]
    try:
        duration = float(video.get("duration") or probe["format"]["duration"])
        fps = float(Fraction(video.get("avg_frame_rate", "0")))
        width, height = int(video["width"]), int(video["height"])
    except (KeyError, ValueError, ZeroDivisionError) as error:
        raise StageError("E_VIDEO_INVALID", "Invalid video metadata") from error
    if not np.isfinite(duration) or duration < 15:
        raise StageError("E_VIDEO_TOO_SHORT", "Minimum duration is 15 seconds")
    if duration > 180:
        raise StageError("E_VIDEO_TOO_LONG", "Maximum duration is 180 seconds")
    if min(width, height) < 720:
        raise StageError("E_VIDEO_LOW_RES", "Short side is below 720 pixels")
    if video.get("codec_name") not in {"h264", "hevc", "prores"} or fps < 24:
        raise StageError("E_VIDEO_INVALID", "Unsupported codec or frame rate")
    return {
        "duration": duration,
        "fps": fps,
        "width": width,
        "height": height,
        "hdr": video.get("color_transfer") in {"arib-std-b67", "smpte2084"},
    }


def transcode_timeout(metadata: dict) -> int:
    """Bound work by source duration, pixel count and the HDR float filter cost."""
    pixels = metadata["width"] * metadata["height"] / (1920 * 1080)
    seconds = metadata["duration"] * max(1, pixels) * (12 if metadata["hdr"] else 4)
    return min(7200, max(600, math.ceil(seconds)))


def ingest(video: Path, directory: Path) -> dict:
    if video.suffix.lower() not in {".mp4", ".mov"}:
        raise StageError("E_VIDEO_INVALID", "Expected MP4 or MOV")
    try:
        metadata = validate_probe(
            json.loads(
                command(
                    [
                        "ffprobe",
                        "-v",
                        "error",
                        "-show_format",
                        "-show_streams",
                        "-of",
                        "json",
                        str(video),
                    ],
                    timeout=30,
                )
            )
        )
    except (RuntimeError, json.JSONDecodeError, subprocess.TimeoutExpired) as error:
        raise StageError("E_VIDEO_INVALID", "Cannot probe video") from error
    # ffmpeg autorotates by default. PTS is regenerated at 30 fps for VFR sources.
    filters = []
    if metadata["hdr"]:
        filters += [
            "zscale=t=linear:npl=100",
            "format=gbrpf32le",
            "zscale=p=bt709",
            "tonemap=tonemap=hable:desat=0",
            "zscale=t=bt709:m=bt709:r=tv",
        ]
    filters += ["fps=30", "setsar=1"]
    try:
        _transcode(video, directory, metadata, filters)
    except (RuntimeError, subprocess.TimeoutExpired) as error:
        raise StageError("E_VIDEO_INVALID", f"Video decode/transcode failed: {error}") from error
    write_json(directory / "metadata.json", metadata)
    return metadata


def _transcode(video: Path, directory: Path, metadata: dict, filters: list[str]) -> None:
    command(
        [
            "ffmpeg",
            "-nostdin",
            "-v",
            "error",
            "-y",
            "-threads",
            "8",
            "-filter_threads",
            "4",
            "-i",
            str(video),
            "-map",
            "0:v:0",
            "-an",
            "-vf",
            ",".join(filters),
            "-c:v",
            "libx264",
            "-crf",
            "16",
            "-preset",
            "fast",
            "-threads",
            "8",
            "-pix_fmt",
            "yuv420p",
            "-map_metadata",
            "-1",
            str(directory / "video.mp4"),
        ],
        timeout=transcode_timeout(metadata),
        log=directory / "ffmpeg.log",
    )


def select_frames(scores: np.ndarray, count: int) -> tuple[list[int], float]:
    if len(scores) < count or not np.isfinite(scores).all() or np.any(scores < 0):
        raise StageError("E_TOO_BLURRY", "Not enough measurable frames")
    best = [
        int(window[np.argmax(scores[window])])
        for window in np.array_split(np.arange(len(scores)), count)
    ]
    threshold = max(float(np.median(scores[best])) * 0.35, 1e-6)
    selected = [index for index in best if scores[index] >= threshold]
    if len(selected) < 0.6 * count:
        raise StageError("E_TOO_BLURRY", "Fewer than 60% of windows are sharp")
    return selected, 1 - len(selected) / count


def extract_frames(video: Path, directory: Path, profile: Profile) -> dict:
    proxy = directory / "proxy"
    proxy.mkdir(exist_ok=True)
    command(
        [
            "ffmpeg",
            "-nostdin",
            "-v",
            "error",
            "-y",
            "-i",
            str(video),
            "-vf",
            "scale=640:640:force_original_aspect_ratio=decrease",
            "-q:v",
            "4",
            str(proxy / "%06d.jpg"),
        ],
        log=directory / "proxy.log",
    )
    images = sorted(proxy.glob("*.jpg"))
    scores = np.array(
        [laplacian_variance(np.asarray(Image.open(path).convert("L"))) for path in images]
    )
    selected, ratio = select_frames(scores, profile.frames)
    # Use ffmpeg's decoded-frame indices; extraction is independent of input PTS/VFR.
    expression = "+".join(f"eq(n\\,{index})" for index in selected)
    full = directory / "images"
    full.mkdir(exist_ok=True)
    selected_png = directory / "selected"
    selected_png.mkdir(exist_ok=True)
    side = profile.train_long_side_px
    command(
        [
            "ffmpeg",
            "-nostdin",
            "-v",
            "error",
            "-y",
            "-i",
            str(video),
            "-vf",
            f"select='{expression}',scale={side}:{side}:force_original_aspect_ratio=decrease",
            "-fps_mode",
            "vfr",
            str(selected_png / "%06d.png"),
        ],
        log=directory / "extract.log",
    )
    for path in sorted(selected_png.glob("*.png")):
        with Image.open(path) as image:
            image.convert("RGB").save(full / f"{path.stem}.jpg", quality=95, subsampling=0)
        path.unlink()
    if len(list(full.glob("*.jpg"))) != len(selected):
        raise RuntimeError("Decoded frame selection count changed")
    result = {
        "indices": selected,
        "scores": scores[selected].tolist(),
        "blur_ratio": ratio,
        "frames_kept": len(selected),
        "fps": 30,
        "jpeg_quality": 95,
    }
    write_json(directory / "selection.json", result)
    return result
