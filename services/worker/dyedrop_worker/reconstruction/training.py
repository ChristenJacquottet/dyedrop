"""Pinned gsplat MCMC training, complete checkpoints and held-out measurements.

Parameter conventions and learning rates follow gsplat v1.5.3's Apache-2.0
example (nerfstudio-project/gsplat); upstream notices remain in the installed package.
"""

from __future__ import annotations

import hashlib
import json
import os
import random
import time
from pathlib import Path

import numpy as np
from PIL import Image

from ..errors import StageError
from ..profiles import Profile
from .files import write_json
from .geometry import split_views
from .quality import (
    RUNTIME_PSNR_THRESHOLD,
    quality_core,
    require_reconstruction_quality,
    surface_quality,
)


def state_signature(value) -> str:
    """Device-independent digest of an actual restored tensor/container state."""
    import torch

    digest = hashlib.sha256()

    def visit(item):
        if isinstance(item, torch.Tensor):
            array = item.detach().cpu().contiguous().numpy()
            digest.update(str((str(array.dtype), array.shape)).encode())
            digest.update(array.tobytes())
        elif isinstance(item, dict):
            for key in sorted(item, key=str):
                digest.update(repr(key).encode())
                visit(item[key])
        elif isinstance(item, (list, tuple)):
            for child in item:
                visit(child)
        else:
            digest.update(repr(item).encode())

    visit(value)
    return digest.hexdigest()


class Dataset:
    def __init__(self, normalized: Path, images: Path):
        import torch

        scene = np.load(normalized / "scene.npz", allow_pickle=False)
        self.points = scene["points"]
        self.colors = scene["colors"]
        self.names = scene["names"].tolist()
        self.views = torch.from_numpy(scene["views"]).cuda()
        self.intrinsics = torch.from_numpy(scene["intrinsics"]).cuda()
        self.images = [
            torch.from_numpy(np.array(Image.open(images / name).convert("RGB")))
            for name in self.names
        ]
        self.masks = [
            torch.from_numpy(
                np.asarray(Image.open(normalized / "masks" / (name + ".png"))).copy() > 0
            )
            for name in self.names
        ]
        valid = [
            i for i, mask in enumerate(self.masks) if 0.03 <= float(mask.float().mean()) <= 0.8
        ]
        test, train, self.duplicate_train_views = split_views(scene["views"])
        self.test = [i for i in test if i in valid]
        self.train = [i for i in train if i in valid]
        if len(valid) < len(self.names) * 0.8:
            raise StageError("E_MASK_FAILED", "Fewer than 80% of undistorted masks have valid area")
        if not self.test or not self.train:
            raise StageError("E_MASK_FAILED", "No valid held-out or training frames")

    def frame(self, index):
        return (self.images[index].cuda().float() / 255, self.masks[index].cuda())


def initialize(dataset: Dataset, seed: int):
    import torch

    torch.manual_seed(seed)
    points = torch.tensor(dataset.points, device="cuda")
    colors = torch.tensor(dataset.colors, device="cuda")
    if len(points) < 5000:
        indices = torch.randint(len(points), (5000 - len(points),), device="cuda")
        colors = torch.cat([colors, colors[indices]])
        points = torch.cat([points, points[indices] + torch.randn_like(points[indices]) * 0.001])
    distances = []
    for start in range(0, len(points), 512):
        distance = torch.cdist(points[start : start + 512], points)
        local = torch.arange(len(distance), device="cuda")
        distance[local, local + start] = float("inf")
        distances.append(distance.topk(3, largest=False).values.square().mean(-1).sqrt())
    scale = torch.cat(distances).clamp_min(1e-4).log()[:, None].repeat(1, 3)
    sh = torch.zeros(len(points), 16, 3, device="cuda")
    sh[:, 0] = (colors - 0.5) / 0.28209479177387814
    return {
        "means": points,
        "scales": scale,
        "quats": torch.nn.functional.normalize(torch.randn(len(points), 4, device="cuda"), dim=-1),
        "opacities": torch.full((len(points),), -2.197224577, device="cuda"),
        "sh0": sh[:, :1],
        "shN": sh[:, 1:],
    }


def optimizers_for(params):
    import torch

    rates = {
        "means": 1.6e-4,
        "scales": 5e-3,
        "quats": 1e-3,
        "opacities": 5e-2,
        "sh0": 2.5e-3,
        "shN": 2.5e-3 / 20,
    }
    return {
        name: torch.optim.Adam([{"params": value, "lr": rates[name]}], eps=1e-15)
        for name, value in params.items()
    }


def render(params, dataset: Dataset, index: int, *, degree: int = 3, feature=None):
    import torch
    from gsplat import rasterization

    height, width = dataset.images[index].shape[:2]
    colors = torch.cat([params["sh0"], params["shN"]], dim=1) if feature is None else feature
    return rasterization(
        means=params["means"],
        quats=params["quats"],
        scales=params["scales"].exp(),
        opacities=params["opacities"].sigmoid(),
        colors=colors,
        viewmats=dataset.views[index : index + 1],
        Ks=dataset.intrinsics[index : index + 1],
        width=width,
        height=height,
        sh_degree=degree if feature is None else None,
        packed=True,
        rasterize_mode="antialiased",
        near_plane=0.01,
        far_plane=100,
    )


def ssim(left, right):
    import torch
    import torch.nn.functional as functional

    x = torch.arange(11, device=left.device, dtype=left.dtype) - 5
    kernel = torch.exp(-x.square() / (2 * 1.5**2))
    kernel = kernel / kernel.sum()
    window = (kernel[:, None] * kernel[None, :]).expand(3, 1, 11, 11)
    left = left.permute(2, 0, 1)[None]
    right = right.permute(2, 0, 1)[None]

    def blur(value):
        return functional.conv2d(value, window, padding=5, groups=3)

    mu1, mu2 = blur(left), blur(right)
    sigma1 = blur(left.square()) - mu1.square()
    sigma2 = blur(right.square()) - mu2.square()
    covariance = blur(left * right) - mu1 * mu2
    return (
        ((2 * mu1 * mu2 + 0.01**2) * (2 * covariance + 0.03**2))
        / ((mu1.square() + mu2.square() + 0.01**2) * (sigma1 + sigma2 + 0.03**2))
    ).mean()


def save_checkpoint(
    path: Path,
    params,
    optimizers,
    exposure,
    exposure_optimizer,
    strategy_state,
    rng,
    step: int,
    total: int,
    seed: int,
):
    import torch

    payload = {
        "version": 1,
        "step": step,
        "total": total,
        "seed": seed,
        "params": params.state_dict(),
        "optimizers": {k: v.state_dict() for k, v in optimizers.items()},
        "exposure": exposure.detach(),
        "exposure_optimizer": exposure_optimizer.state_dict(),
        "strategy": strategy_state,
        "rng_cpu": torch.get_rng_state(),
        "rng_cuda": torch.cuda.get_rng_state_all(),
        "rng_numpy": rng.bit_generator.state,
        "rng_python": random.getstate(),
        "schedule_step": step,
    }
    temporary = path.with_suffix(".tmp")
    torch.save(payload, temporary)
    os.replace(temporary, path)


def train(
    dataset: Dataset,
    directory: Path,
    profile: Profile,
    *,
    seed=41,
    initial=None,
    steps: int | None = None,
    checkpoint_every=5000,
) -> dict:
    import torch
    from gsplat.cuda._backend import _C
    from gsplat.strategy import MCMCStrategy

    # The pinned extension loader consumes Python RNG while importing/building.
    # Finish process setup before establishing or restoring training RNG state.
    if _C is None:
        raise RuntimeError("The gsplat CUDA extension is unavailable")
    total = steps or profile.iterations
    checkpoint = directory / "checkpoint.pt"
    saved = (
        torch.load(checkpoint, map_location="cuda", weights_only=True)
        if checkpoint.is_file()
        else None
    )
    if saved and (saved["total"] != total or saved["seed"] != seed):
        raise RuntimeError("Checkpoint configuration does not match")
    torch.manual_seed(seed)
    random.seed(seed)
    rng = np.random.default_rng(seed)
    values = (
        saved["params"]
        if saved
        else (initial if initial is not None else initialize(dataset, seed))
    )
    params = torch.nn.ParameterDict(
        {name: torch.nn.Parameter(value.cuda()) for name, value in values.items()}
    )
    optimizers = optimizers_for(params)
    exposure = torch.nn.Parameter(
        torch.eye(3, 4, device="cuda")[None].repeat(len(dataset.names), 1, 1)
    )
    exposure_optimizer = torch.optim.Adam([exposure], lr=1e-3)
    strategy = MCMCStrategy(cap_max=profile.max_gaussians, refine_stop_iter=total - 500)
    strategy.check_sanity(params, optimizers)
    strategy_state = strategy.initialize_state()
    start = 0
    if saved:
        for name, optimizer in optimizers.items():
            optimizer.load_state_dict(saved["optimizers"][name])
        exposure.data.copy_(saved["exposure"])
        exposure_optimizer.load_state_dict(saved["exposure_optimizer"])
        strategy_state = saved["strategy"]
        start = saved["step"]
        if saved["schedule_step"] != start:
            raise RuntimeError("Checkpoint schedule mismatch")
        rng.bit_generator.state = saved["rng_numpy"]
        random.setstate(saved["rng_python"])
        torch.set_rng_state(saved["rng_cpu"].cpu())
        torch.cuda.set_rng_state_all([state.cpu() for state in saved["rng_cuda"]])
        restored = {
            "params": params.state_dict(),
            "optimizers": {k: v.state_dict() for k, v in optimizers.items()},
            "exposure": exposure.detach(),
            "exposure_optimizer": exposure_optimizer.state_dict(),
            "strategy": strategy_state,
            "rng_cpu": torch.get_rng_state(),
            "rng_cuda": torch.cuda.get_rng_state_all(),
            "rng_numpy": rng.bit_generator.state,
            "rng_python": random.getstate(),
            "schedule_step": start,
        }
        signatures = {key: state_signature(value) for key, value in restored.items()}
        if any(signatures[key] != state_signature(saved[key]) for key in restored):
            raise RuntimeError("Restored training state differs from its checkpoint")
        write_json(
            directory / "resume.json",
            {
                "loaded_step": start,
                "next_step": start + 1,
                "optimizer_states": sorted(saved["optimizers"]),
                "restored_exposure": True,
                "restored_rng": ["cpu", "cuda", "numpy", "python"],
                "schedule_step": start,
                "verified_state_sha256": signatures,
            },
        )
        del saved
    torch.cuda.reset_peak_memory_stats()
    started = time.monotonic()
    for step in range(start, total):
        index = int(rng.choice(dataset.train))
        image, mask = dataset.frame(index)
        background = torch.rand(3, device="cuda")
        rgb, alpha, info = render(
            params, dataset, index, degree=3 if initial is not None else min(3, step // 1000)
        )
        rgb, alpha = rgb[0], alpha[0]
        identity = torch.eye(3, 4, device="cuda")
        matrix = identity + exposure[index] - exposure[dataset.train].mean(dim=0)
        prediction = rgb @ matrix[:, :3].T + alpha * matrix[:, 3] + (1 - alpha) * background
        target = image * mask[..., None] + background * (~mask)[..., None]
        loss = 0.8 * (prediction - target).abs().mean() + 0.2 * (1 - ssim(prediction, target))
        loss += 0.01 * params["opacities"].sigmoid().mean() + 0.01 * params["scales"].exp().mean()
        loss += 1e-3 * (matrix - torch.eye(3, 4, device="cuda")).square().mean()
        if not torch.isfinite(loss):
            raise StageError("E_TRAIN_DIVERGED", "Non-finite training loss")
        loss.backward()
        learning_rate = 1.6e-4 * 0.01 ** (step / max(total - 1, 1))
        optimizers["means"].param_groups[0]["lr"] = learning_rate
        for optimizer in [*optimizers.values(), exposure_optimizer]:
            optimizer.step()
            optimizer.zero_grad(set_to_none=True)
        if initial is None:
            strategy.step_post_backward(
                params, optimizers, strategy_state, step, info, lr=learning_rate
            )
        if (step + 1) % 100 == 0 or step + 1 == total:
            torch.cuda.synchronize()
            progress = {
                "step": step + 1,
                "total": total,
                "loss": float(loss.detach()),
                "gaussians": len(params["means"]),
                "resumed_from": start,
            }
            write_json(directory / "progress.json", progress)
            print(json.dumps(progress), flush=True)
        if (step + 1) % checkpoint_every == 0:
            save_checkpoint(
                checkpoint,
                params,
                optimizers,
                exposure,
                exposure_optimizer,
                strategy_state,
                rng,
                step + 1,
                total,
                seed,
            )
    torch.cuda.synchronize()
    seconds = time.monotonic() - started
    save_checkpoint(
        directory / "trained.pt",
        params,
        optimizers,
        exposure,
        exposure_optimizer,
        strategy_state,
        rng,
        total,
        total,
        seed,
    )
    return {
        "iterations": total,
        "resumed_from": start,
        "seconds_this_attempt": seconds,
        "gaussians": len(params["means"]),
        "peak_vram_bytes": torch.cuda.max_memory_allocated(),
        "peak_reserved_vram_bytes": torch.cuda.max_memory_reserved(),
        "train_frames": len(dataset.train),
        "heldout_frames": len(dataset.test),
        "excluded_repeated_train_views": [dataset.names[i] for i in dataset.duplicate_train_views],
    }


def load_params(path: Path):
    import torch

    payload = torch.load(path, map_location="cuda", weights_only=True)
    return {name: value.detach() for name, value in payload["params"].items()}


def evaluate(
    params,
    dataset: Dataset,
    directory: Path,
    *,
    mask_source="SAM 2 propagated masks",
    runtime_quality: bool = False,
) -> dict:
    import torch
    from torchmetrics.image.lpip import LearnedPerceptualImagePatchSimilarity

    from .models import verify_model

    verify_model(
        Path(torch.hub.get_dir()) / "checkpoints/alexnet-owt-7be5be79.pth",
        "torch/hub/checkpoints/alexnet-owt-7be5be79.pth",
    )

    metric = LearnedPerceptualImagePatchSimilarity(net_type="alex", normalize=False).cuda().eval()
    measurements = []
    with torch.no_grad():
        for index in dataset.test:
            image, mask = dataset.frame(index)
            rgb, alpha, _ = render(params, dataset, index)
            prediction = rgb[0].clamp(0, 1)
            mse = (prediction[mask] - image[mask]).square().mean()
            masked_target = image * mask[..., None]
            masked_prediction = prediction * mask[..., None]
            perceptual = metric(
                masked_prediction.permute(2, 0, 1)[None] * 2 - 1,
                masked_target.permute(2, 0, 1)[None] * 2 - 1,
            ).item()
            metric.reset()
            measurements.append(
                {
                    "frame": dataset.names[index],
                    "masked_psnr": float(-10 * torch.log10(mse.clamp_min(1e-12))),
                    "ssim": float(ssim(masked_prediction, masked_target)),
                    "lpips": perceptual,
                    "alpha_foreground_precision": float(
                        ((alpha[0, ..., 0] >= 0.5) & mask).sum()
                        / (alpha[0, ..., 0] >= 0.5).sum().clamp_min(1)
                    ),
                    "alpha_foreground_recall": float(
                        ((alpha[0, ..., 0] >= 0.5) & mask).sum() / mask.sum().clamp_min(1)
                    ),
                }
            )
            if runtime_quality:
                core, radius = quality_core(dataset.masks[index].numpy())
                core_tensor = torch.from_numpy(core).to(mask.device)
                core_mse = (prediction[core_tensor] - image[core_tensor]).square().mean()
                measurements[-1].update(
                    quality_psnr=float(-10 * torch.log10(core_mse.clamp_min(1e-12))),
                    quality_core_fraction=float(core.sum() / mask.sum().item()),
                    quality_core_erosion_px=radius,
                )
            Image.fromarray((prediction.cpu().numpy() * 255).astype(np.uint8)).save(
                directory / f"heldout-{index:03d}.png"
            )
    result: dict = {
        key: float(np.mean([row[key] for row in measurements]))
        for key in [
            "masked_psnr",
            "ssim",
            "lpips",
            "alpha_foreground_precision",
            "alpha_foreground_recall",
        ]
    }
    result.update(
        {
            "heldout_frames": len(measurements),
            "per_frame": measurements,
            "mask_source": mask_source,
            "exposure_at_evaluation": "discarded; no held-out exposure fitting",
            "lpips_backend": "torchmetrics 1.8.2, AlexNet LPIPS v0.1",
        }
    )
    if runtime_quality:
        result.update(
            quality_psnr=float(np.mean([row["quality_psnr"] for row in measurements])),
            quality_core_fraction=float(
                np.mean([row["quality_core_fraction"] for row in measurements])
            ),
            quality_mask="SAM interior; erosion >=8 px, scaled at 8/1000 long-side pixels",
            runtime_quality_threshold_db=RUNTIME_PSNR_THRESHOLD,
        )
    write_json(directory / "metrics.json", result)
    return result


def product_gaussians(params, dataset: Dataset):
    import torch

    outside_minus_inside = torch.zeros(len(params["means"]), device="cuda")
    for index in dataset.train:
        feature = torch.ones(len(params["means"]), 1, device="cuda", requires_grad=True)
        rendered, _, _ = render(params, dataset, index, feature=feature)
        mask = dataset.masks[index].cuda()
        signed = torch.where(mask, -1.0, 1.0)
        gradient = torch.autograd.grad((rendered[0, ..., 0] * signed).sum(), feature)[0]
        outside_minus_inside += gradient[:, 0].detach()
    keep = (
        (outside_minus_inside <= 0)
        & (params["means"][:, 1] >= -0.01)
        & (params["opacities"].sigmoid() >= 0.005)
        & (params["scales"].exp().amax(dim=1) <= 0.25)
    )
    if keep.sum() < 100:
        raise StageError("E_TRAIN_DIVERGED", "Cleanup removed almost all Gaussians")
    return keep


def cleanup(dataset: Dataset, trained: Path, directory: Path, profile: Profile, seed: int) -> dict:
    import torch
    from gsplat import export_splats

    params = load_params(trained)
    torch.cuda.reset_peak_memory_stats()
    keep = product_gaussians(params, dataset)
    pruned = {name: value[keep] for name, value in params.items()}
    pruning = {
        "before": len(keep),
        "before_fine_tune": int(keep.sum()),
        "fine_tune_iterations": 1000,
    }
    pruning_peak = torch.cuda.max_memory_allocated()
    fine_tune = train(dataset, directory, profile, seed=seed, initial=pruned, steps=1000)
    final = load_params(directory / "trained.pt")
    # Fine-tuning can move a Gaussian below the plane or back across a mask.
    # Reapply the same cuts; keep the complete optimization checkpoint intact.
    keep = product_gaussians(final, dataset)
    final = {name: value[keep] for name, value in final.items()}
    if any(not torch.isfinite(value).all() for value in final.values()):
        raise StageError("E_TRAIN_DIVERGED", "Non-finite final model parameters")
    temporary = directory / "final.tmp"
    torch.save({"params": final}, temporary)
    os.replace(temporary, directory / "final.pt")
    pruning["after"] = int(keep.sum())
    higher_energy = final["shN"].square().sum((1, 2))
    dc_energy = final["sh0"].square().sum((1, 2))
    opacity = final["opacities"].sigmoid()
    surface = surface_quality(
        float((higher_energy * opacity).sum() / (dc_energy * opacity).sum().clamp_min(1e-8))
    )
    write_json(directory / "surface_quality.json", surface)
    metrics = evaluate(final, dataset, directory, runtime_quality=True)
    require_reconstruction_quality(metrics)
    model = directory / "model"
    model.mkdir(exist_ok=True)
    export_splats(
        **{name: final[name] for name in ["means", "scales", "quats", "opacities", "sh0", "shN"]},
        format="ply",
        save_to=str(model / "splat.ply"),
    )
    return {
        **pruning,
        "peak_vram_bytes": max(pruning_peak, torch.cuda.max_memory_allocated()),
        "peak_reserved_vram_bytes": torch.cuda.max_memory_reserved(),
        "fine_tune_peak_vram_bytes": fine_tune["peak_vram_bytes"],
        "metrics": metrics,
        **surface,
    }
