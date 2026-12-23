"""Antialiased 3D Gaussian Splat rasterizer with studio cyclorama and 3D ground contact shadow."""

from __future__ import annotations

import math

import numpy as np

from ..color.oklab import oklab_to_srgb_gamut_clipped, srgb_to_oklab
from ..reconstruction.spz import SplatCloud


def look_at_camera(
    eye: np.ndarray,
    target: np.ndarray,
    width: int,
    height: int,
    fov_deg: float = 32.0,
) -> tuple[np.ndarray, np.ndarray]:
    """Return `(viewmat, K)` in OpenCV convention (+Z forward, +X right, +Y down)."""
    forward = np.asarray(target, dtype=np.float64) - np.asarray(eye, dtype=np.float64)
    forward = forward / max(float(np.linalg.norm(forward)), 1e-12)
    up_world = np.array([0.0, 1.0, 0.0], dtype=np.float64)
    if abs(float(np.dot(forward, up_world))) > 0.995:
        up_world = np.array([0.0, 0.0, 1.0], dtype=np.float64)
    right = np.cross(forward, up_world)
    right = right / max(float(np.linalg.norm(right)), 1e-12)
    down = np.cross(forward, right)
    rot = np.stack([right, down, forward], axis=0)
    viewmat = np.eye(4, dtype=np.float64)
    viewmat[:3, :3] = rot
    viewmat[:3, 3] = -rot @ np.asarray(eye, dtype=np.float64)

    fy = 0.5 * height / math.tan(math.radians(fov_deg) * 0.5)
    k_mat = np.array(
        [[fy, 0.0, width * 0.5], [0.0, fy, height * 0.5], [0.0, 0.0, 1.0]],
        dtype=np.float64,
    )
    return viewmat, k_mat


def _quats_to_rotmats(quats: np.ndarray) -> np.ndarray:
    """Convert (N, 4) normalized (w, x, y, z) quaternions to (N, 3, 3) rotation matrices."""
    q = np.asarray(quats, dtype=np.float64)
    norms = np.linalg.norm(q, axis=1, keepdims=True)
    q = np.where(
        norms > 1e-12, q / np.where(norms > 1e-12, norms, 1.0), np.array([1.0, 0.0, 0.0, 0.0])
    )
    w, x, y, z = q[:, 0], q[:, 1], q[:, 2], q[:, 3]
    out = np.empty((len(q), 3, 3), dtype=np.float64)
    out[:, 0, 0] = 1.0 - 2.0 * (y * y + z * z)
    out[:, 0, 1] = 2.0 * (x * y - w * z)
    out[:, 0, 2] = 2.0 * (x * z + w * y)
    out[:, 1, 0] = 2.0 * (x * y + w * z)
    out[:, 1, 1] = 1.0 - 2.0 * (x * x + z * z)
    out[:, 1, 2] = 2.0 * (y * z - w * x)
    out[:, 2, 0] = 2.0 * (x * z - w * y)
    out[:, 2, 1] = 2.0 * (y * z + w * x)
    out[:, 2, 2] = 1.0 - 2.0 * (x * x + y * y)
    return out


def backdrop_rgb_from_srgb(swatch_rgb: np.ndarray, mode: str = "light") -> np.ndarray:
    """Compute studio cyclorama base RGB in OKLab matching `@dyedrop/colorway` `backdropHex`."""
    lab = srgb_to_oklab(np.asarray(swatch_rgb, dtype=np.float64).reshape(1, 3))[0]
    chroma = float(math.hypot(float(lab[1]), float(lab[2])))
    lightness = 0.93 if mode == "light" else 0.22
    target_c = 0.0 if chroma < 0.01 else 0.022
    scale = (target_c / chroma) if chroma > 0 else 0.0
    out_lab = np.array(
        [[lightness, float(lab[1]) * scale, float(lab[2]) * scale]], dtype=np.float64
    )
    return oklab_to_srgb_gamut_clipped(out_lab)[0]


def render_studio_backdrop(
    width: int,
    height: int,
    base_rgb: np.ndarray,
    viewmat: np.ndarray,
    k_mat: np.ndarray,
    *,
    shadow_center: tuple[float, float] = (0.0, 0.0),
    shadow_radii: tuple[float, float] = (0.95, 0.45),
    shadow_strength: float = 0.28,
) -> np.ndarray:
    """Render a smooth OKLab-tinted studio cyclorama with a perspective ground contact shadow."""
    yy, xx = np.mgrid[0:height, 0:width].astype(np.float64)
    nx = (xx / max(width - 1, 1)) * 2.0 - 1.0
    ny = (yy / max(height - 1, 1)) * 2.0 - 1.0

    # Soft studio cyclorama dome: luminous center behind product, subtle floor sweep vignette.
    dist2 = (nx * 0.85) ** 2 + ((ny + 0.08) * 0.92) ** 2
    vignette = np.clip(1.0 - 0.095 * dist2, 0.84, 1.04)
    horizon_lift = 0.025 * np.exp(-((ny - 0.12) ** 2) / 0.18)
    bg = np.clip(base_rgb[None, None, :] * (vignette + horizon_lift)[..., None], 0.0, 1.0)

    # Intersect camera rays with ground plane y = 0 for a true 3D perspective contact shadow.
    rot = viewmat[:3, :3]
    trans = viewmat[:3, 3]
    cam_origin = -rot.T @ trans
    dirs_cam = np.stack(
        [
            (xx - k_mat[0, 2]) / k_mat[0, 0],
            (yy - k_mat[1, 2]) / k_mat[1, 1],
            np.ones_like(xx),
        ],
        axis=-1,
    )
    dirs_world = dirs_cam @ rot
    dy = dirs_world[..., 1]
    hit = dy < -1e-4
    t = np.where(hit, -cam_origin[1] / np.where(hit, dy, -1.0), -1.0)
    valid = hit & (t > 0.0) & (t < 25.0)
    gx = cam_origin[0] + t * dirs_world[..., 0]
    gz = cam_origin[2] + t * dirs_world[..., 2]

    rx = max(float(shadow_radii[0]), 0.1)
    rz = max(float(shadow_radii[1]), 0.1)
    r2 = ((gx - shadow_center[0]) / rx) ** 2 + ((gz - shadow_center[1]) / rz) ** 2
    # Two-lobe contact + ambient occlusion shadow for grounded product feel.
    tight = np.exp(-r2 * 2.4) * 0.65
    soft = np.exp(-r2 * 0.72) * 0.35
    shadow = np.where(valid, shadow_strength * (tight + soft), 0.0)
    return np.clip(bg * (1.0 - shadow[..., None]), 0.0, 1.0)


def _rasterize_cuda_gsplat(
    cloud: SplatCloud,
    rgb: np.ndarray,
    viewmat: np.ndarray,
    k_mat: np.ndarray,
    width: int,
    height: int,
) -> tuple[np.ndarray, np.ndarray] | None:
    """Fast path using PyTorch + gsplat CUDA rasterization when running in the GPU container."""
    try:
        import torch
        from gsplat import rasterization
    except ImportError:
        return None
    if not torch.cuda.is_available():
        return None
    device = torch.device("cuda")
    means = torch.from_numpy(cloud.means.astype(np.float32)).to(device)
    quats = torch.from_numpy(cloud.quats.astype(np.float32)).to(device)
    scales = torch.from_numpy(np.exp(np.clip(cloud.scales, -10.0, 3.0)).astype(np.float32)).to(
        device
    )
    opacities = torch.from_numpy(cloud.alpha().astype(np.float32)).to(device)
    colors = torch.from_numpy(np.clip(rgb, 0.0, 1.0).astype(np.float32)).to(device)
    vm = torch.from_numpy(viewmat.astype(np.float32))[None].to(device)
    km = torch.from_numpy(k_mat.astype(np.float32))[None].to(device)
    with torch.no_grad():
        rendered, alphas, _ = rasterization(
            means=means,
            quats=quats,
            scales=scales,
            opacities=opacities,
            colors=colors,
            viewmats=vm,
            Ks=km,
            width=width,
            height=height,
            rasterize_mode="antialiased",
        )
    return rendered[0].clamp(0.0, 1.0).cpu().numpy(), alphas[0, ..., 0].clamp(
        0.0, 1.0
    ).cpu().numpy()


def rasterize_gaussians(
    cloud: SplatCloud,
    rgb: np.ndarray,
    viewmat: np.ndarray,
    k_mat: np.ndarray,
    width: int,
    height: int,
    *,
    use_cuda: bool = True,
    max_radius_px: int = 10,
    slice_size: int = 1280,
) -> tuple[np.ndarray, np.ndarray]:
    """Rasterize 3D Gaussians into antialiased `(rgb_img, alpha_img)` float arrays in `[0, 1]`.

    Uses `gsplat` on CUDA when available and enabled; otherwise runs a vectorized EWA 2D
    elliptical Gaussian rasterizer on CPU with depth-sliced Beer-Lambert alpha compositing.
    """
    if use_cuda:
        gpu_out = _rasterize_cuda_gsplat(cloud, rgb, viewmat, k_mat, width, height)
        if gpu_out is not None:
            return gpu_out

    means = cloud.means.astype(np.float64)
    rot_v = np.asarray(viewmat[:3, :3], dtype=np.float64)
    t_v = np.asarray(viewmat[:3, 3], dtype=np.float64)
    cam = means @ rot_v.T + t_v
    z = cam[:, 2]
    fx, fy = float(k_mat[0, 0]), float(k_mat[1, 1])
    cx, cy = float(k_mat[0, 2]), float(k_mat[1, 2])

    in_front = z > 0.05
    if not in_front.any():
        return np.zeros((height, width, 3), dtype=np.float64), np.zeros(
            (height, width), dtype=np.float64
        )

    u = np.zeros(len(means), dtype=np.float64)
    v = np.zeros(len(means), dtype=np.float64)
    u[in_front] = fx * (cam[in_front, 0] / z[in_front]) + cx
    v[in_front] = fy * (cam[in_front, 1] / z[in_front]) + cy

    pad = float(max_radius_px + 2)
    alpha_all = cloud.alpha()
    visible = (
        in_front
        & (alpha_all > 0.008)
        & (u >= -pad)
        & (u < width + pad)
        & (v >= -pad)
        & (v < height + pad)
    )
    idx = np.flatnonzero(visible)
    if len(idx) == 0:
        return np.zeros((height, width, 3), dtype=np.float64), np.zeros(
            (height, width), dtype=np.float64
        )

    # Sort back-to-front (largest camera Z first) for painter's over compositing across depth bands.
    order = idx[np.argsort(z[idx])[::-1]]
    p_cam = cam[order]
    u_s = u[order]
    v_s = v[order]
    alpha_s = np.clip(alpha_all[order], 0.0, 0.99)
    rgb_s = np.clip(np.asarray(rgb[order], dtype=np.float64), 0.0, 1.0)

    # Compute exact 3D -> 2D EWA projected covariance matrices for all visible splats.
    rot_q = _quats_to_rotmats(cloud.quats[order])
    lin_scales = np.exp(np.clip(cloud.scales[order].astype(np.float64), -10.0, 2.5))
    rs = rot_q * lin_scales[:, None, :]
    # Transform RS directly into camera space: VRS = R_view @ (R_q * S), Sigma_cam = VRS @ VRS^T
    vrs = np.einsum("ab,nbc->nac", rot_v, rs)
    sigma_cam = np.einsum("nab,ncb->nac", vrs, vrs)

    inv_z = 1.0 / p_cam[:, 2]
    inv_z2 = inv_z * inv_z
    j00 = fx * inv_z
    j02 = -fx * p_cam[:, 0] * inv_z2
    j11 = fy * inv_z
    j12 = -fy * p_cam[:, 1] * inv_z2

    s00 = sigma_cam[:, 0, 0]
    s01 = sigma_cam[:, 0, 1]
    s02 = sigma_cam[:, 0, 2]
    s11 = sigma_cam[:, 1, 1]
    s12 = sigma_cam[:, 1, 2]
    s22 = sigma_cam[:, 2, 2]

    # J @ Sigma_cam @ J^T + 0.22 * I (crisp EWA antialiasing filter without edge haloing)
    t00 = j00 * s00 + j02 * s02
    t01 = j00 * s01 + j02 * s12
    t02 = j00 * s02 + j02 * s22
    t11 = j11 * s11 + j12 * s12
    t12 = j11 * s12 + j12 * s22

    cov_a = t00 * j00 + t02 * j02 + 0.22
    cov_b = t01 * j11 + t02 * j12
    cov_c = t11 * j11 + t12 * j12 + 0.22

    det = np.maximum(cov_a * cov_c - cov_b * cov_b, 1e-6)
    inv_a = cov_c / det
    inv_b = -cov_b / det
    inv_c = cov_a / det

    mid = 0.5 * (cov_a + cov_c)
    disc = np.sqrt(np.maximum(0.25 * (cov_a - cov_c) ** 2 + cov_b * cov_b, 0.0))
    lam_max = np.maximum(mid + disc, 0.20)
    radii = np.clip(np.ceil(2.25 * np.sqrt(lam_max)).astype(np.int32), 1, max_radius_px)

    # Precompute integer offset stencils per radius tier so small splats stay ultra fast.
    tier_bounds = [2, 4, 7, max_radius_px]
    stencils: dict[int, tuple[np.ndarray, np.ndarray]] = {}
    for r in tier_bounds:
        grid = np.arange(-r, r + 1, dtype=np.int32)
        dy_g, dx_g = np.meshgrid(grid, grid, indexing="ij")
        stencils[r] = (dx_g.ravel(), dy_g.ravel())

    canvas_rgb = np.zeros((height, width, 3), dtype=np.float64)
    canvas_a = np.zeros((height, width), dtype=np.float64)
    num_vis = len(order)
    step = max(int(slice_size), 64)

    for start in range(0, num_vis, step):
        end = min(start + step, num_vis)
        tau_buf = np.zeros((height, width), dtype=np.float64)
        col_buf = np.zeros((height, width, 3), dtype=np.float64)

        sub_r = radii[start:end]
        prev_bound = 0
        for bound in tier_bounds:
            local = np.flatnonzero((sub_r > prev_bound) & (sub_r <= bound))
            prev_bound = bound
            if len(local) == 0:
                continue
            g_idx = start + local
            dx_off, dy_off = stencils[bound]
            cx_i = np.rint(u_s[g_idx]).astype(np.int32)
            cy_i = np.rint(v_s[g_idx]).astype(np.int32)

            px = cx_i[:, None] + dx_off[None, :]
            py = cy_i[:, None] + dy_off[None, :]
            in_img = (px >= 0) & (px < width) & (py >= 0) & (py < height)

            fx_d = px.astype(np.float64) - u_s[g_idx, None]
            fy_d = py.astype(np.float64) - v_s[g_idx, None]
            quad = 0.5 * (
                inv_a[g_idx, None] * fx_d * fx_d
                + 2.0 * inv_b[g_idx, None] * fx_d * fy_d
                + inv_c[g_idx, None] * fy_d * fy_d
            )
            valid_pix = in_img & (quad < 4.6)
            if not valid_pix.any():
                continue

            sp_i, pix_j = np.nonzero(valid_pix)
            a_val = alpha_s[g_idx[sp_i]] * np.exp(-quad[sp_i, pix_j])
            strong = a_val > 0.004
            if not strong.any():
                continue
            sp_i = sp_i[strong]
            pix_j = pix_j[strong]
            a_val = np.minimum(a_val[strong], 0.99)
            tau = -np.log1p(-a_val)

            tx = px[sp_i, pix_j]
            ty = py[sp_i, pix_j]
            c_vals = rgb_s[g_idx[sp_i]] * tau[:, None]
            np.add.at(tau_buf, (ty, tx), tau)
            np.add.at(col_buf, (ty, tx), c_vals)

        hit = tau_buf > 1e-6
        if not hit.any():
            continue
        slice_a = 1.0 - np.exp(-tau_buf[hit])
        slice_rgb = col_buf[hit] / tau_buf[hit, None]
        inv_sa = 1.0 - slice_a
        canvas_rgb[hit] = slice_a[:, None] * slice_rgb + inv_sa[:, None] * canvas_rgb[hit]
        canvas_a[hit] = slice_a + inv_sa * canvas_a[hit]

    return np.clip(canvas_rgb, 0.0, 1.0), np.clip(canvas_a, 0.0, 1.0)
