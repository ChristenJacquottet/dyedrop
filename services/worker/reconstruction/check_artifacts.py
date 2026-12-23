"""Validate persisted M1 output through its published PLY/JSON/NPZ contracts."""

import json
import sys
from pathlib import Path

import numpy as np
import torch

from dyedrop_worker.reconstruction.files import digest, read_json, write_json
from dyedrop_worker.reconstruction.training import Dataset, load_params, render

root = Path(sys.argv[1])
metadata = read_json(root / "scene_meta.json")
assert metadata["status"] == "ready"
assert metadata["model_sha256"] == digest(root / "model/splat.ply")
assert metadata["product_mask_valid_fraction"] >= 0.8
assert metadata["stages"]["train"]["iterations"] == 7000
assert metadata["stages"]["cleanup"]["fine_tune_iterations"] == 1000
scene = np.load(root / "normalize/scene.npz", allow_pickle=False)
assert np.isfinite(scene["points"]).all() and len(scene["points"]) >= 20
assert np.isfinite(scene["views"]).all()
assert np.allclose(
    scene["views"][:, :3, :3] @ scene["views"][:, :3, :3].transpose(0, 2, 1),
    np.eye(3),
    atol=1e-4,
)
assert np.all(scene["intrinsics"][:, [0, 1], [0, 1]] > 0)
assert metadata["metrics"]["heldout_frames"] >= 6
path = root / "model/splat.ply"
with path.open("rb") as source:
    header = []
    while True:
        line = source.readline(256).decode("ascii").strip()
        header.append(line)
        if line == "end_header":
            break
        if not line or len(header) > 100:
            raise ValueError("Invalid PLY header")
    offset = source.tell()
assert header[:2] == ["ply", "format binary_little_endian 1.0"]
count = int(next(line.split()[-1] for line in header if line.startswith("element vertex ")))
properties = [line.split()[-1] for line in header if line.startswith("property float ")]
expected = [
    "x",
    "y",
    "z",
    *[f"f_dc_{i}" for i in range(3)],
    *[f"f_rest_{i}" for i in range(45)],
    "opacity",
    *[f"scale_{i}" for i in range(3)],
    *[f"rot_{i}" for i in range(4)],
]
assert properties == expected
assert count == metadata["stages"]["cleanup"]["after"]
assert path.stat().st_size == offset + count * len(properties) * 4
data = np.memmap(path, dtype="<f4", offset=offset, shape=(count, len(properties)), mode="r")
assert np.isfinite(data).all()
quaternion_norms = np.linalg.norm(data[:, -4:], axis=1)
assert (quaternion_norms > 1e-8).all()
values = torch.from_numpy(np.array(data)).cuda()
decoded = {
    "means": values[:, :3],
    "sh0": values[:, None, 3:6],
    "shN": values[:, 6:51].reshape(count, 3, 15).permute(0, 2, 1),
    "opacities": values[:, 51],
    "scales": values[:, 52:55],
    "quats": values[:, 55:59],
}
trained = load_params(root / "cleanup/final.pt")
parameter_error = max(float((decoded[key] - trained[key]).abs().max()) for key in decoded)
assert parameter_error <= 1e-7
assert float(decoded["means"][:, 1].min()) >= -0.010001
assert float(decoded["scales"].exp().max()) <= 0.250001
assert float(decoded["opacities"].sigmoid().min()) >= 0.004999
dataset = Dataset(root / "normalize", root / "sfm/undistorted/images")
with torch.no_grad():
    ply_rgb, _, _ = render(decoded, dataset, dataset.test[0])
    trained_rgb, _, _ = render(trained, dataset, dataset.test[0])
    render_error = float((ply_rgb - trained_rgb).abs().max())
assert render_error <= 1e-6
result = {
    "passed": True,
    "vertices": count,
    "float_properties": len(properties),
    "ply_bytes": path.stat().st_size,
    "model_sha256": metadata["model_sha256"],
    "ply_roundtrip_max_parameter_error": parameter_error,
    "ply_roundtrip_max_rgb_error": render_error,
    "bounds": {"min": data[:, :3].min(0).tolist(), "max": data[:, :3].max(0).tolist()},
    "quaternion_norm": {"min": float(quaternion_norms.min()), "max": float(quaternion_norms.max())},
    "notes": "PLY stores log-scales/raw-opacity and SH degree 3 in the pinned gsplat conventions.",
}
write_json(root / "artifact-verification.json", result)
print(json.dumps(result, indent=2))
