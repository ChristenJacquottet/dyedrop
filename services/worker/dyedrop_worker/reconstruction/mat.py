"""Printable marker layouts and metric alignment from recovered camera rays."""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
from PIL import Image

A4 = "dyedrop-a4-v1"
LETTER = "dyedrop-letter-v1"
PAPER_MM = {A4: (210.0, 297.0), LETTER: (215.9, 279.4)}
PIXELS_PER_MM = 8


def marker_layout(layout: str = A4) -> dict[int, np.ndarray]:
    """DICT_5X5_100, 25 mm black squares; coordinates in metres."""
    end_row, first_id = {A4: (0.128, 0), LETTER: (0.118, 16)}[layout]
    centers = [(float(x), z) for z in [-end_row, end_row] for x in np.linspace(-0.075, 0.075, 4)]
    centers += [(-0.085, z) for z in np.linspace(-0.085, 0.085, 4)]
    centers += [(0.085, z) for z in np.linspace(-0.085, 0.085, 4)]
    corners = np.array([[-1, 0, -1], [1, 0, -1], [1, 0, 1], [-1, 0, 1]]) * 0.0125
    return {i: corners + [x, 0, z] for i, (x, z) in enumerate(centers, start=first_id)}


def marker_background(pixels: np.ndarray) -> np.ndarray:
    """Detected mat markers are background prompts, independent of any GT masks."""
    import cv2

    detector = cv2.aruco.ArucoDetector(cv2.aruco.getPredefinedDictionary(cv2.aruco.DICT_5X5_100))
    corners, ids, _ = detector.detectMarkers(pixels)
    background = np.zeros(pixels.shape[:2], dtype=np.uint8)
    if ids is not None:
        for identifier, quad in zip(ids.ravel(), corners, strict=True):
            if 0 <= identifier < 32:
                cv2.fillConvexPoly(background, np.rint(quad[0]).astype(np.int32), 1)
    return background.astype(bool)


def _mat_artwork(layout: str) -> tuple[Image.Image, str]:
    import cv2
    from PIL import ImageDraw

    dictionary = cv2.aruco.getPredefinedDictionary(cv2.aruco.DICT_5X5_100)
    width, height = PAPER_MM[layout]
    center_x, center_y = width / 2, height / 2
    texture = Image.new(
        "RGB", (round(width * PIXELS_PER_MM), round(height * PIXELS_PER_MM)), "white"
    )
    draw = ImageDraw.Draw(texture)
    svg = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width:g}mm" height="{height:g}mm" '
        f'viewBox="0 0 {width:g} {height:g}"><rect width="{width:g}" height="{height:g}" '
        'fill="white"/>'
    ]
    rng = np.random.default_rng(41)
    texture_x, texture_y = round(center_x - 60), round(center_y - 59.5)
    for y_mm in range(texture_y, texture_y + 120):
        for x_mm in range(texture_x, texture_x + 120):
            gray = int(rng.integers(190, 246))
            x, y = x_mm * PIXELS_PER_MM, y_mm * PIXELS_PER_MM
            draw.rectangle((x, y, x + PIXELS_PER_MM - 1, y + PIXELS_PER_MM - 1), fill=(gray,) * 3)
            svg.append(
                f'<rect x="{x_mm}" y="{y_mm}" width="1" height="1" '
                f'fill="rgb({gray},{gray},{gray})"/>'
            )
    for identifier, corners in marker_layout(layout).items():
        bits = cv2.aruco.generateImageMarker(dictionary, identifier, 7)
        marker_x, marker_y = corners[0, [0, 2]] * 1000 + [center_x, center_y]
        marker = Image.fromarray(bits).resize((200, 200), Image.Resampling.NEAREST).convert("RGB")
        texture.paste(marker, (round(marker_x * PIXELS_PER_MM), round(marker_y * PIXELS_PER_MM)))
        for row, col in np.argwhere(bits == 0):
            svg.append(
                f'<rect x="{marker_x + col * 25 / 7:.6f}" y="{marker_y + row * 25 / 7:.6f}" '
                'width="3.571429" height="3.571429" fill="black"/>'
            )
    left, right, bar_y = center_x - 25, center_x + 25, center_y + 87.5
    for label_y, size, label in [
        (center_y - 95.5, 5, "dyedrop.com"),
        (bar_y - 5, 3, "50 mm - print at 100%"),
    ]:
        svg.append(
            f'<text x="{center_x:g}" y="{label_y:g}" text-anchor="middle" '
            f'font-family="sans-serif" font-size="{size}">{label}</text>'
        )
        draw.text((center_x * 8, label_y * 8), label, fill="black", anchor="ms", font_size=size * 8)
    svg.append(
        f'<path d="M{left:g} {bar_y - 2:g}v4 M{left:g} {bar_y:g}h50 M{right:g} {bar_y - 2:g}v4" '
        'fill="none" stroke="black" stroke-width="0.3"/>'
    )
    draw.line((left * 8, bar_y * 8, right * 8, bar_y * 8), fill="black", width=3)
    for tick_x in [left, right]:
        draw.line((tick_x * 8, (bar_y - 2) * 8, tick_x * 8, (bar_y + 2) * 8), fill="black", width=3)
    svg.append("</svg>")
    return texture, "\n".join(svg)


def write_mat(directory: Path) -> dict:
    """Write actual-size A4 and Letter PDFs and the original A4 texture/SVG."""
    directory.mkdir(parents=True, exist_ok=True)
    printable = {}
    for layout, paper in [(A4, "a4"), (LETTER, "letter")]:
        artwork, svg = _mat_artwork(layout)
        if layout == A4:
            (directory / "capture-mat.svg").write_text(svg, encoding="utf-8")
            artwork.save(directory / "capture-mat.png")
        width, height = PAPER_MM[layout]
        file = f"capture-mat-{paper}.pdf"
        artwork.convert("L").save(
            directory / file,
            dpi=(artwork.width * 25.4 / width, artwork.height * 25.4 / height),
            quality=95,
        )
        printable[paper] = {"file": file, "layout": layout, "page_mm": [width, height]}
    result = {
        "layout": A4,
        "dictionary": "DICT_5X5_100",
        "marker_mm": 25,
        "print": "Choose your paper size. Print at 100% / actual size with fit-to-page off.",
        "printable": printable,
        "scale_bar_mm": 50,
        "placement": (
            "Place beside a long product, on the same flat table. Keep at least two complete "
            "markers visible across the orbit. Use one mat per capture. "
            "Measure the printed bar as 50 mm before capture."
        ),
        "corners_metres": {str(i): points.tolist() for i, points in marker_layout().items()},
    }
    (directory / "layout.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
    return result


def similarity(source: np.ndarray, target: np.ndarray) -> np.ndarray:
    """Least-squares proper similarity from source coordinates to target."""
    left, right = source.mean(0), target.mean(0)
    x, y = source - left, target - right
    u, values, vt = np.linalg.svd(y.T @ x / len(x))
    sign = np.ones(3)
    sign[-1] = np.linalg.det(u @ vt)
    rotation = (u * sign) @ vt
    scale = (values * sign).sum() / np.mean(np.sum(x * x, axis=1))
    transform = np.eye(4)
    transform[:3, :3] = scale * rotation
    transform[:3, 3] = right - scale * rotation @ left
    return transform


def align_corners(source: np.ndarray, target: np.ndarray, *, seed=41) -> dict:
    from .geometry import transform_points

    if len(source) < 8:
        raise ValueError("At least eight triangulated marker corners are required")
    rng = np.random.default_rng(seed)
    best = np.zeros(len(source), dtype=bool)
    for _ in range(300):
        subset = rng.choice(len(source), 3, replace=False)
        if np.linalg.matrix_rank(target[subset] - target[subset].mean(0)) < 2:
            continue
        transform = similarity(source[subset], target[subset])
        residual = np.linalg.norm(transform_points(source, transform) - target, axis=1)
        inside = residual < 0.004
        if inside.sum() > best.sum():
            best = inside
    if best.sum() < max(8, len(source) * 0.75):
        raise ValueError("Marker layout is inconsistent with the recovered cameras")
    transform = similarity(source[best], target[best])
    residual = np.linalg.norm(transform_points(source[best], transform) - target[best], axis=1)
    return {
        "world_to_metric": transform.tolist(),
        "metres_per_sfm_unit": float(np.linalg.norm(transform[:3, 0])),
        "corners": int(best.sum()),
        "inlier_indices": np.flatnonzero(best).tolist(),
        "rms_metres": float(np.sqrt(np.mean(residual**2))),
    }


def recover_mat(model: dict, images: Path) -> dict | None:
    import cv2

    dictionary = cv2.aruco.getPredefinedDictionary(cv2.aruco.DICT_5X5_100)
    detector = cv2.aruco.ArucoDetector(dictionary)
    layouts = {name: marker_layout(name) for name in PAPER_MM}
    known_ids = set().union(*layouts.values())
    observations: dict = {}
    for image in model["images"].values():
        pixels = np.array(Image.open(images / image["name"]).convert("L"))
        corners, ids, _ = detector.detectMarkers(pixels)
        if ids is None:
            continue
        camera = model["cameras"][image["camera"]]
        f, cx, cy, radial = camera["params"]
        intrinsic = np.array([[f, 0, cx], [0, f, cy], [0, 0, 1]])
        center = np.linalg.inv(image["view"])[:3, 3]
        for marker, corners2d in zip(ids.ravel(), corners, strict=True):
            if int(marker) not in known_ids:
                continue
            normalized = cv2.undistortPoints(
                corners2d + 0.5, intrinsic, np.array([radial, 0.0, 0.0, 0.0])
            ).reshape(4, 2)
            for index, xy in enumerate(normalized):
                ray = image["view"][:3, :3].T @ np.r_[xy, 1]
                ray /= np.linalg.norm(ray)
                observations.setdefault((int(marker), index), []).append((center, ray))
    triangulated = {}
    for (marker, index), rays in observations.items():
        if len(rays) < 2:
            continue
        centers, directions = map(np.array, zip(*rays, strict=True))
        # A short baseline gives an unstable scale; require at least 2 degrees.
        if np.min(directions @ directions.T) > np.cos(np.radians(2)):
            continue
        projectors = np.eye(3)[None] - directions[:, :, None] * directions[:, None, :]
        point = np.linalg.lstsq(
            projectors.sum(0), np.einsum("nij,nj->i", projectors, centers), rcond=None
        )[0]
        distances = np.linalg.norm(np.cross(point - centers, directions), axis=1)
        depths = np.linalg.norm(point - centers, axis=1)
        if np.quantile(distances / depths, 0.9) > 0.003:
            continue
        triangulated[marker, index] = point
    camera_y = np.array([np.linalg.inv(i["view"])[:3, 3] for i in model["images"].values()])
    fits = []
    for name, layout in layouts.items():
        keys = [key for key in triangulated if key[0] in layout]
        if len(keys) < 8:
            continue
        source = np.array([triangulated[key] for key in keys])
        target = np.array([layout[marker][index] for marker, index in keys])
        try:
            result = align_corners(source, target)
        except ValueError:
            continue
        transform = np.array(result["world_to_metric"])
        if np.median(camera_y @ transform[1, :3] + transform[1, 3]) > 0:
            markers = {keys[i][0] for i in result.pop("inlier_indices")}
            fits.append({**result, "marker_ids": sorted(markers), "layout": name})
    # Use a single coordinate system even if both paper sizes are present.
    return fits[0] if len(fits) == 1 else None
