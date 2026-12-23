"""Compare real interrupted/uninterrupted normal CLI runs in the M1 image."""

import json
import sys
from pathlib import Path

import torch

from dyedrop_worker.reconstruction.files import read_json, write_json
from dyedrop_worker.reconstruction.training import Dataset, evaluate, load_params, state_signature

root = Path(sys.argv[1])
results = {}
states = {}
for kind in ["reference", "interrupted"]:
    directory = root / kind
    dataset = Dataset(directory / "normalize", directory / "sfm/undistorted/images")
    output = directory / "comparison"
    output.mkdir(exist_ok=True)
    results[kind] = evaluate(load_params(directory / "train/trained.pt"), dataset, output)
    states[kind] = torch.load(directory / "train/trained.pt", weights_only=True, map_location="cpu")
keys = ["rng_cpu", "rng_cuda", "rng_numpy", "rng_python", "schedule_step"]
matching = {
    key: state_signature(states["reference"][key]) == state_signature(states["interrupted"][key])
    for key in keys
}
reference, interrupted = states["reference"]["params"], states["interrupted"]["params"]
differences = {
    key: {
        "same_shape": reference[key].shape == interrupted[key].shape,
        "mean_absolute_difference": (
            float((reference[key] - interrupted[key]).abs().mean())
            if reference[key].shape == interrupted[key].shape
            else None
        ),
    }
    for key in reference
}
delta = abs(results["reference"]["masked_psnr"] - results["interrupted"]["masked_psnr"])
evidence = read_json(root / "evidence.json")
evidence.update(
    {
        "final_rng_and_schedule_match": matching,
        "final_parameter_differences": differences,
        "metrics": results,
        "psnr_delta_db": delta,
        "comparison_passed": all(matching.values()) and delta <= 0.25,
        "notes": (
            "CUDA rasterization uses atomic reductions; no bitwise final-model equality claimed."
        ),
    }
)
write_json(root / "evidence.json", evidence)
print(json.dumps(evidence, indent=2))
sys.exit(0 if evidence["comparison_passed"] else 1)
