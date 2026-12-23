"""Object-centered coordinates derived from masked sparse observations."""

from __future__ import annotations

import numpy as np


def fit_plane_inliers(
    points: np.ndarray, cameras: np.ndarray, *, seed: int = 41
) -> tuple[np.ndarray, float, np.ndarray]:
    if len(points) < 20:
        raise ValueError("Not enough background points for a ground plane")
    rng = np.random.default_rng(seed)
    extent = np.linalg.norm(np.quantile(points, 0.9, axis=0) - np.quantile(points, 0.1, axis=0))
    tolerance = max(float(extent) * 0.008, 1e-6)
    best = np.zeros(len(points), dtype=bool)
    for _ in range(600):
        triangle = points[rng.choice(len(points), 3, replace=False)]
        normal = np.cross(triangle[1] - triangle[0], triangle[2] - triangle[0])
        norm = np.linalg.norm(normal)
        if norm < 1e-10:
            continue
        normal /= norm
        inside = np.abs((points - triangle[0]) @ normal) < tolerance
        if inside.sum() > best.sum():
            best = inside
    if best.sum() < max(15, len(points) * 0.3):
        raise ValueError("Background does not establish a reliable ground plane")
    center = np.mean(points[best], axis=0)
    normal = np.linalg.svd(points[best] - center, full_matrices=False)[2][-1]
    if (cameras.mean(axis=0) - center) @ normal < 0:
        normal = -normal
    offset = float(-center @ normal)
    refined = np.abs(points @ normal + offset) < tolerance
    inliers = refined if refined.sum() >= 3 else best
    return normal, offset, inliers


def fit_plane(
    points: np.ndarray, cameras: np.ndarray, *, seed: int = 41
) -> tuple[np.ndarray, float]:
    normal, offset, _ = fit_plane_inliers(points, cameras, seed=seed)
    return normal, offset


def normalization(points: np.ndarray, normal: np.ndarray, offset: float) -> np.ndarray:
    if len(points) < 20:
        raise ValueError("Not enough product points")
    norm = np.linalg.norm(normal)
    normal, offset = normal / norm, offset / norm
    reference = np.eye(3)[np.argmin(np.abs(normal))]
    x = np.cross(normal, reference)
    x /= np.linalg.norm(x)
    z = np.cross(x, normal)
    rotation = np.stack([x, normal, z])
    coordinates = points @ rotation.T
    footprint = (coordinates.min(axis=0) + coordinates.max(axis=0)) / 2
    footprint[1] = -offset
    origin = rotation.T @ footprint
    radius = float(np.max(np.linalg.norm(points - origin, axis=1)))
    if not np.isfinite(radius) or radius <= 1e-8:
        raise ValueError("Degenerate product extent")
    transform = np.eye(4)
    transform[:3, :3] = rotation / radius
    transform[:3, 3] = -rotation @ origin / radius
    return transform


def product_inliers(points: np.ndarray, normal: np.ndarray, offset: float) -> np.ndarray:
    """Exclude below-table and isolated far triangulations before deriving scale."""
    center = np.median(points, axis=0)
    distances = np.linalg.norm(points - center, axis=1)
    extent = float(np.quantile(distances, 0.99))
    return (points @ normal + offset >= -0.01 * extent) & (distances <= 2 * extent)


def plane_inliers(points: np.ndarray, normal: np.ndarray, offset: float) -> np.ndarray:
    """Identify points lying within the fit_plane tolerance band of a fitted ground plane."""
    if len(points) == 0:
        return np.zeros(0, dtype=bool)
    norm = float(np.linalg.norm(normal))
    if not np.isfinite(norm) or norm <= 1e-12:
        return np.zeros(len(points), dtype=bool)
    unit_normal, unit_offset = normal / norm, float(offset / norm)
    extent = np.linalg.norm(np.quantile(points, 0.9, axis=0) - np.quantile(points, 0.1, axis=0))
    tolerance = max(float(extent) * 0.008, 1e-6)
    return np.abs(points @ unit_normal + unit_offset) < tolerance


def plane_noise_sigma(
    points: np.ndarray,
    normal: np.ndarray,
    offset: float,
    *,
    inliers: np.ndarray | None = None,
) -> float:
    """Estimate ground-plane triangulation thickness via MAD over plane inliers."""
    if len(points) == 0:
        return 1e-6
    norm = float(np.linalg.norm(normal))
    if not np.isfinite(norm) or norm <= 1e-12:
        return 1e-6
    mask = inliers if inliers is not None else plane_inliers(points, normal, offset)
    sample = (
        points[mask] if len(mask) == len(points) and int(np.count_nonzero(mask)) >= 3 else points
    )
    heights = np.abs(sample @ (normal / norm) + offset / norm)
    return max(float(np.median(heights) * 1.4826), 1e-6)


def has_product_relief(
    points: np.ndarray,
    cameras: np.ndarray,
    normal: np.ndarray,
    offset: float,
    plane_sigma: float = 0.0,
) -> bool:
    """Verify candidate sparse points stand in 3D above the supporting plane.

    A center-point mask on an off-center capture can segment a flat floor tile or
    mat patch. Reject coplanar surface patches before normalization and training.
    """
    if len(points) < 20 or len(cameras) == 0:
        return False
    norm = float(np.linalg.norm(normal))
    if not np.isfinite(norm) or norm <= 1e-12:
        return False
    unit_normal, unit_offset = normal / norm, float(offset / norm)
    try:
        transform = normalization(points, unit_normal, unit_offset)
    except ValueError:
        return False
    normalized_y = transform_points(points, transform)[:, 1]
    heights = points @ unit_normal + unit_offset
    orbit_radius = float(np.median(np.linalg.norm(cameras - np.median(points, axis=0), axis=1)))
    if not np.isfinite(orbit_radius) or orbit_radius <= 1e-8:
        return False
    return bool(
        float(np.quantile(normalized_y, 0.9)) >= 0.08
        and float(np.quantile(heights, 0.9)) >= max(0.015 * orbit_radius, 4.5 * plane_sigma)
    )


def split_views(views: np.ndarray) -> tuple[list[int], list[int], list[int]]:
    """Hold out every tenth view and keep repeated poses out of its training set."""
    test = list(range(0, len(views), 10))
    centers = np.linalg.inv(views)[:, :3, 3]
    tolerance = max(float(np.median(np.linalg.norm(centers, axis=1))) * 0.001, 1e-6)
    train, duplicates = [], []
    for index in range(len(views)):
        if index in test:
            continue
        distance = np.linalg.norm(centers[test] - centers[index], axis=1)
        relative = views[test, :3, :3] @ views[index, :3, :3].T
        cosine = (np.trace(relative, axis1=1, axis2=2) - 1) / 2
        if np.any((distance < tolerance) & (cosine > np.cos(np.radians(0.1)))):
            duplicates.append(index)
        else:
            train.append(index)
    return test, train, duplicates


def transform_points(points: np.ndarray, transform: np.ndarray) -> np.ndarray:
    return points @ transform[:3, :3].T + transform[:3, 3]


def coverage(camera_centers: np.ndarray) -> dict:
    angles = np.sort(np.mod(np.arctan2(camera_centers[:, 0], camera_centers[:, 2]), 2 * np.pi))
    gaps = np.diff(np.r_[angles, angles[0] + 2 * np.pi])
    span = float(np.degrees(2 * np.pi - gaps.max()))
    elevation = np.degrees(
        np.arctan2(camera_centers[:, 1], np.linalg.norm(camera_centers[:, [0, 2]], axis=1))
    )
    warnings = []
    if span < 300:
        warnings.append("W_COVERAGE_BACK")
    if elevation.max() < 30:
        warnings.append("W_COVERAGE_TOP")
    return {
        "azimuth_coverage_deg": span,
        "min_elevation_deg": float(elevation.min()),
        "max_elevation_deg": float(elevation.max()),
        "warnings": warnings,
    }
