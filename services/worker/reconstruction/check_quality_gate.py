"""Calibrate runtime interior quality separately from reconstruction/material gates."""

import json
import sys
from pathlib import Path

import numpy as np

from dyedrop_worker.reconstruction.files import write_json
from dyedrop_worker.reconstruction.quality import RUNTIME_PSNR_THRESHOLD, quality_core
from dyedrop_worker.reconstruction.training import Dataset, evaluate, load_params

rows = []
for argument in sys.argv[1:]:
    root = Path(argument)
    output = Path("/runs/quality-calibration") / root.name
    output.mkdir(parents=True, exist_ok=True)
    dataset = Dataset(root / "normalize", root / "sfm/undistorted/images")
    metrics = evaluate(
        load_params(root / "cleanup/final.pt"), dataset, output, runtime_quality=True
    )
    controls: dict[str, list[float]] = {"missing_black_product": [], "inverted_product": []}
    for index in dataset.test:
        core, _ = quality_core(dataset.masks[index].numpy())
        target = dataset.images[index].numpy().astype(float) / 255
        for name, prediction in [
            ("missing_black_product", np.zeros_like(target)),
            ("inverted_product", 1 - target),
        ]:
            mse = np.square(prediction[core] - target[core]).mean()
            controls[name].append(float(-10 * np.log10(max(mse, 1e-12))))
    scores = {name: float(np.mean(values)) for name, values in controls.items()}
    assert all(value < RUNTIME_PSNR_THRESHOLD for value in scores.values())
    rows.append(
        {
            "run": str(root),
            "whole_mask_psnr": metrics["masked_psnr"],
            "interior_psnr": metrics["quality_psnr"],
            "core_fraction": metrics["quality_core_fraction"],
            "runtime_would_pass": metrics["quality_psnr"] >= RUNTIME_PSNR_THRESHOLD,
            "negative_controls_db": scores,
        }
    )
assert len(rows) >= 3 and all(row["runtime_would_pass"] for row in rows[:2])
record = {
    "threshold_db": RUNTIME_PSNR_THRESHOLD,
    "rows": rows,
    "notes": (
        "Whole-mask PSNR remains diagnostic. Gloss is a separate warning, not a "
        "quality-negative label. Ground-truth foreground PSNR >=28 dB remains the M1 gate."
    ),
}
write_json(Path("/runs/quality-calibration/evidence.json"), record)
print(json.dumps(record, indent=2))
