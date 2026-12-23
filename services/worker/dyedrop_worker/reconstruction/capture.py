"""The complete capture CLI slice, composed through the existing durable stage runner."""

from __future__ import annotations

import importlib.metadata
import json
import os
import shutil
from collections.abc import Callable
from dataclasses import dataclass, replace
from pathlib import Path

import numpy as np

from ..errors import StageError, capture_notice
from ..pipeline.stage import StageContext, StageResult, run_stages
from ..profiles import DOWNGRADE, PROFILES, Profile
from .files import digest, read_json, write_json

STAGES = ["ingest", "frames", "masks", "sfm", "normalize", "train", "cleanup"]


@dataclass(frozen=True)
class CaptureOptions:
    video: Path
    out: Path
    models: Path
    profile: Profile
    seed: int = 41
    until: str = "cleanup"
    checkpoint_every: int = 5000


@dataclass
class CaptureStage:
    name: str
    title: str
    configuration: dict
    action: Callable[[StageContext], dict]
    version: int = 1
    resumable: bool = False

    def inputs(self, ctx: StageContext) -> dict:
        return self.configuration

    def run(self, ctx: StageContext) -> dict:
        print(json.dumps({"stage": self.name, "status": "started"}), flush=True)
        result = self.action(ctx)
        print(json.dumps({"stage": self.name, "status": "completed"}), flush=True)
        return result


def _stages(options: CaptureOptions, source_hash: str) -> list[CaptureStage]:
    from .frames import extract_frames, ingest
    from .segmentation import segment
    from .sfm import prepare_normalized, reconstruct

    root = options.out
    os.environ["TORCH_HOME"] = str(options.models / "torch")
    checkpoint = options.models / "sam2.1_hiera_large.pt"
    environment: dict[str, str | None] = {}
    for name in ["torch", "gsplat", "pillow", "numpy", "torchmetrics"]:
        try:
            environment[name] = importlib.metadata.version(name)
        except importlib.metadata.PackageNotFoundError:
            environment[name] = None
    base_configuration = {
        "video_sha256": source_hash,
        "seed": options.seed,
        "checkpoint_every": options.checkpoint_every,
        "environment": environment,
        "runtime_source": os.environ.get("DYEDROP_RUNTIME_SOURCE"),
        "colmap": "bd1fcf654d2dd8fefa1466999c190a246f83f4b9",
        "sam2": "2b90b9f5ceec907a1c18123530e92e794ad901a4",
    }
    needs_sam2 = STAGES.index(options.until) >= STAGES.index("masks")
    model_configuration = {
        **base_configuration,
        "sam2_sha256": digest(checkpoint) if needs_sam2 and checkpoint.is_file() else None,
    }

    def training(ctx):
        from .training import Dataset, train

        dataset = Dataset(root / "normalize", root / "sfm/undistorted/images")
        return train(
            dataset,
            ctx.stage_dir("train"),
            ctx.profile,
            seed=options.seed,
            checkpoint_every=options.checkpoint_every,
        )

    def cleaning(ctx):
        from .training import Dataset, cleanup

        dataset = Dataset(root / "normalize", root / "sfm/undistorted/images")
        return cleanup(
            dataset, root / "train/trained.pt", ctx.stage_dir("cleanup"), ctx.profile, options.seed
        )

    actions = [
        (
            "ingest",
            "Checking your video",
            lambda ctx: ingest(options.video, ctx.stage_dir("ingest")),
        ),
        (
            "frames",
            "Picking sharp frames",
            lambda ctx: extract_frames(
                root / "ingest/video.mp4", ctx.stage_dir("frames"), ctx.profile
            ),
        ),
        (
            "masks",
            "Finding the product",
            lambda ctx: segment(
                root / "frames/images",
                ctx.stage_dir("masks"),
                checkpoint,
                int(np.argmax(read_json(root / "frames/selection.json")["scores"])),
                require_valid=False,
            ),
        ),
        (
            "sfm",
            "Working out camera positions",
            lambda ctx: reconstruct(root / "frames/images", ctx.stage_dir("sfm")),
        ),
        (
            "normalize",
            "Working out camera positions",
            lambda ctx: prepare_normalized(
                root / "sfm",
                root / "masks",
                ctx.stage_dir("normalize"),
                images=root / "frames/images",
                checkpoint=checkpoint,
                seed_frame=int(np.argmax(read_json(root / "frames/selection.json")["scores"])),
            ),
        ),
        ("train", "Building the 3D model", training),
        ("cleanup", "Cleaning up", cleaning),
    ]
    return [
        CaptureStage(
            name,
            title,
            base_configuration if name in {"ingest", "frames"} else model_configuration,
            action,
            version={
                "ingest": 2,
                "frames": 2,
                "masks": 10,
                "sfm": 4,
                "normalize": 13,
                "train": 6,
                "cleanup": 8,
            }.get(name, 1),
            resumable=name == "train",
        )
        for name, title, action in actions
        if STAGES.index(name) <= STAGES.index(options.until)
    ]


def _capture_report(completed: list[StageResult]) -> dict:
    stages = {
        result.name: {
            **result.metrics,
            "skipped": result.skipped,
            "seconds_this_attempt": result.seconds,
        }
        for result in completed
    }
    scene = next((result.metrics for result in completed if result.name == "normalize"), {})
    warnings = []
    if "sfm" in stages and stages["sfm"]["registered_fraction"] < 0.9:
        warnings.append("W_SFM_LOW_REGISTRATION")
    if scene:
        warnings.extend(scene["coverage"]["warnings"])
        if scene["capture_mat"] is None:
            warnings.append("W_MAT_SCALE_UNAVAILABLE")
    if "cleanup" in stages:
        warnings.extend(stages["cleanup"].get("warnings", []))
    return {
        **scene,
        "stages": stages,
        "warnings": warnings,
        "warning_details": [capture_notice(code) for code in warnings],
    }


def process_capture(options: CaptureOptions) -> dict:
    options = replace(
        options,
        video=options.video.resolve(),
        out=options.out.resolve(),
        models=options.models.resolve(),
    )
    root = options.out
    marker = root / ".dyedrop-run.json"
    if root.exists() and any(root.iterdir()) and not marker.is_file():
        raise ValueError(
            "Output directory is not an owned reconstruction run; existing files preserved"
        )
    if marker.exists() and read_json(marker).get("format") != "dyedrop-reconstruction-v1":
        raise ValueError("Unknown output-directory marker; existing files preserved")
    if not options.video.is_file():
        raise StageError("E_VIDEO_INVALID", "Video path does not exist")
    if options.checkpoint_every <= 0:
        raise ValueError("Checkpoint interval must be positive")
    root.mkdir(parents=True, exist_ok=True)
    source_hash = digest(options.video)
    write_json(marker, {"format": "dyedrop-reconstruction-v1", "video_sha256": source_hash})
    (root / "failure.json").unlink(missing_ok=True)
    requested = options.profile.name
    for attempt in range(2):
        attempt_info = {
            "requested_profile": requested,
            "effective_profile": options.profile.name,
            "profile_downgraded": requested != options.profile.name,
            "video_sha256": source_hash,
            "seed": options.seed,
        }
        write_json(root / "scene_meta.json", {**attempt_info, "status": "processing"})
        completed: list[StageResult] = []
        try:
            run_stages(
                _stages(options, source_hash),
                StageContext(root, options.profile),
                on_complete=completed.append,
            )
            metadata: dict = {
                **attempt_info,
                **_capture_report(completed),
                "status": "ready" if options.until == "cleanup" else "diagnostic_partial",
            }
            if options.until == "cleanup":
                (root / "model").mkdir(exist_ok=True)
                shutil.copyfile(root / "cleanup/model/splat.ply", root / "model/splat.ply")
                metadata["model_sha256"] = digest(root / "model/splat.ply")
                metadata["metrics"] = read_json(root / "cleanup/metrics.json")
            write_json(root / "scene_meta.json", metadata)
            return metadata
        except Exception as error:
            if (
                type(error).__name__ == "OutOfMemoryError"
                and attempt == 0
                and options.profile.name in DOWNGRADE
            ):
                import torch

                torch.cuda.empty_cache()
                options = replace(options, profile=PROFILES[DOWNGRADE[options.profile.name]])
                continue
            code = error.code if isinstance(error, StageError) else "E_INTERNAL"
            detail = error.detail if isinstance(error, StageError) else str(error)
            write_json(root / "failure.json", {**capture_notice(code), "detail": detail})
            write_json(
                root / "scene_meta.json",
                {
                    **attempt_info,
                    **_capture_report(completed),
                    "status": "failed",
                    "error_code": code,
                },
            )
            raise
    raise RuntimeError("Profile fallback exhausted")
