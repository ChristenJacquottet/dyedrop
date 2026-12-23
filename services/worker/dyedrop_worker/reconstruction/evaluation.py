"""Independent synthetic foreground masks, excluded from all reconstruction stages."""

from __future__ import annotations

from pathlib import Path

import numpy as np
from PIL import Image

from .files import command, digest, read_json, write_json
from .sfm import read_model, undistort_mask


def evaluate_synthetic(run: Path, fixture: Path, output: Path) -> dict:
    import torch

    from .training import Dataset, evaluate, load_params

    metadata = read_json(run / "scene_meta.json")
    model_sha = digest(run / "model/splat.ply")
    state_sha = digest(run / "cleanup/final.pt")
    artifacts = read_json(run / "cleanup/_done.json")["artifacts"]
    if metadata["status"] != "ready" or metadata["model_sha256"] != model_sha:
        raise RuntimeError("Evaluation requires a completed run with a verified model")
    if artifacts["final.pt"] != state_sha or artifacts["model/splat.ply"] != model_sha:
        raise RuntimeError("Evaluation artifacts differ from the completed cleanup stage")
    if digest(fixture / "capture.mp4") != metadata["video_sha256"]:
        raise RuntimeError("Ground-truth fixture does not match the reconstructed video")
    output.mkdir(parents=True, exist_ok=True)
    indices = read_json(run / "frames/selection.json")["indices"]
    expression = "+".join(f"eq(n\\,{index})" for index in indices)
    selected = output / "selected_masks"
    selected.mkdir(exist_ok=True)
    command(
        [
            "ffmpeg",
            "-nostdin",
            "-v",
            "error",
            "-y",
            "-i",
            str(fixture / "foreground.mkv"),
            "-vf",
            f"select='{expression}'",
            "-fps_mode",
            "vfr",
            str(selected / "%06d.png"),
        ],
        log=output / "align-masks.log",
    )
    report = read_json(run / "sfm/report.json")
    original = read_model(run / "sfm" / report["source_model"] / "text")
    final = read_model(run / "sfm/undistorted/sparse/text")
    old_by_name = {image["name"]: image for image in original["images"].values()}
    new_by_name = {image["name"]: image for image in final["images"].values()}
    dataset = Dataset(run / "normalize", run / "sfm/undistorted/images")
    for index in dataset.test:
        name = dataset.names[index]
        source = original["cameras"][old_by_name[name]["camera"]]
        target = final["cameras"][new_by_name[name]["camera"]]
        mask = (
            np.asarray(
                Image.open(selected / (Path(name).stem + ".png")).resize(
                    (source["width"], source["height"]), Image.Resampling.NEAREST
                )
            )
            > 127
        )
        aligned = undistort_mask(mask, source, target).astype(bool)
        if not aligned.any():
            raise RuntimeError("Ground-truth foreground mask is empty")
        dataset.masks[index] = torch.from_numpy(aligned)
    result = evaluate(
        load_params(run / "cleanup/final.pt"),
        dataset,
        output,
        mask_source="Blender object-index ground truth, video-aligned and undistorted",
    )
    result["threshold_db"] = 28
    result["model_sha256"] = model_sha
    result["final_model_state_sha256"] = state_sha
    result["optimization_checkpoint_sha256"] = digest(run / "cleanup/trained.pt")
    result["video_sha256"] = metadata["video_sha256"]
    result["foreground_sha256"] = digest(fixture / "foreground.mkv")
    result["passes_m1_synthetic_psnr"] = result["masked_psnr"] >= 28
    result["notes"] = (
        "Held-out video frames; no GT masks or camera poses used in reconstruction/training."
    )
    write_json(output / "metrics.json", result)
    return result
