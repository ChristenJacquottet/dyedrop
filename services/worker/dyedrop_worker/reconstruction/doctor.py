"""Execute tiny real GPU/API checks before spending time on a capture."""

from __future__ import annotations

import importlib.metadata
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image

from .files import command


def doctor() -> dict:
    import cv2
    import torch
    from gsplat import rasterization
    from gsplat.strategy import MCMCStrategy
    from sam2.build_sam import build_sam2_video_predictor

    if not torch.cuda.is_available():
        raise RuntimeError("Reconstruction requires CUDA inside this image")
    versions = {
        name: importlib.metadata.version(name)
        for name in ["torch", "torchvision", "gsplat", "numpy", "pillow", "torchmetrics"]
    }
    if versions["gsplat"] != "1.5.3":
        raise RuntimeError("Unexpected gsplat API version")
    camera = torch.eye(4, device="cuda")[None]
    intrinsic = torch.tensor([[[40.0, 0, 16], [0, 40, 16], [0, 0, 1]]], device="cuda")
    means = torch.tensor([[0.0, 0, 2.0]], device="cuda", requires_grad=True)
    color = torch.ones(1, 3, device="cuda", requires_grad=True)
    image, alpha, _ = rasterization(
        means,
        torch.tensor([[1.0, 0, 0, 0]], device="cuda"),
        torch.full((1, 3), 0.1, device="cuda"),
        torch.full((1,), 0.8, device="cuda"),
        color,
        camera,
        intrinsic,
        32,
        32,
        sh_degree=None,
        rasterize_mode="antialiased",
    )
    image.sum().backward()
    assert torch.isfinite(means.grad).all() and color.grad.abs().sum() > 0
    assert alpha.max() > 0
    assert callable(build_sam2_video_predictor)
    strategy = MCMCStrategy()
    assert strategy.initialize_state()["binoms"].shape == (51, 51)
    help_text = command(["colmap", "-h"], timeout=30)
    if "4.2.1" not in help_text or "global_mapper" not in help_text:
        raise RuntimeError("COLMAP version or global mapper command mismatch")
    blender = command(["blender", "--version"], timeout=30).splitlines()[0]
    from .mat import write_mat

    if cv2.__version__ != "4.12.0":
        raise RuntimeError("Unexpected OpenCV marker API version")
    with tempfile.TemporaryDirectory() as temporary:
        write_mat(Path(temporary))
        pixels = np.array(Image.open(Path(temporary) / "capture-mat.png").convert("L"))
        _, ids, _ = cv2.aruco.ArucoDetector(
            cv2.aruco.getPredefinedDictionary(cv2.aruco.DICT_5X5_100)
        ).detectMarkers(pixels)
        if ids is None or set(ids.ravel()) != set(range(16)):
            raise RuntimeError("Capture mat marker round-trip failed")
    return {
        "versions": versions,
        "cuda": torch.version.cuda,
        "device": torch.cuda.get_device_name(),
        "rasterization_backward": True,
        "mcmc_api": True,
        "sam_video_api": True,
        "colmap_global_mapper": True,
        "blender": blender,
        "opencv": cv2.__version__,
        "capture_mat_markers": len(ids),
    }
