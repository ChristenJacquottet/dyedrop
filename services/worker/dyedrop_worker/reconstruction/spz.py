"""Stage 9 — Standard 3DGS PLY reader/writer, Niantic SPZ v2 I/O, and scale-proxy decimation.

Note: `decimate_splats` implements `scale_proxy_decimation_v1` (opacity * cross-sectional
scale area proxy) as a CPU-runnable preview bundler; full SPEC.md §10.2.9 16-view
projected-area decimation remains separate GPU-verified M2 work. Web bundles default to
DC-only (`sh_degree=0`) for compact browser streaming.
"""

from __future__ import annotations

import gzip
import struct
from dataclasses import dataclass
from pathlib import Path

import numpy as np

SPZ_MAGIC = 0x5053474E  # "NGSP" little-endian
SPZ_VERSION = 2
SPZ_HEADER = struct.Struct("<III4B")
SPZ_COLOR_SCALE = 0.15
SPZ_FLAG_ANTIALIASED = 0x01
DECIMATION_METHOD = "scale_proxy_decimation_v1"

SH_DEGREE_TO_DIM = {0: 0, 1: 3, 2: 8, 3: 15}
SH_DIM_TO_DEGREE = {dim: deg for deg, dim in SH_DEGREE_TO_DIM.items()}


@dataclass(frozen=True)
class SplatCloud:
    """In-memory 3D Gaussian Splat cloud in standard gsplat/Inria parameterization."""

    means: np.ndarray  # (N, 3) float32 world positions
    scales: np.ndarray  # (N, 3) float32 log-scales
    quats: np.ndarray  # (N, 4) float32 normalized (w, x, y, z) quaternions
    opacities: np.ndarray  # (N,) float32 opacity logits
    sh0: np.ndarray  # (N, 3) float32 SH DC coefficients (f_dc_0..2)
    shN: np.ndarray | None = None  # (N, K, 3) float32 higher-order SH or None

    @property
    def count(self) -> int:
        return int(len(self.means))

    @property
    def sh_degree(self) -> int:
        if self.shN is None or self.shN.shape[1] == 0:
            return 0
        dim = int(self.shN.shape[1])
        if dim not in SH_DIM_TO_DEGREE:
            raise ValueError(f"Unsupported higher-order SH band count: {dim}")
        return SH_DIM_TO_DEGREE[dim]

    def alpha(self) -> np.ndarray:
        return 1.0 / (1.0 + np.exp(-np.clip(self.opacities.astype(np.float64), -30.0, 30.0)))


def _sigmoid(x: np.ndarray) -> np.ndarray:
    return 1.0 / (1.0 + np.exp(-np.clip(x, -30.0, 30.0)))


def _inv_sigmoid(y: np.ndarray) -> np.ndarray:
    clamped = np.clip(y, 1e-6, 1.0 - 1e-6)
    return np.log(clamped / (1.0 - clamped))


def _normalize_quats(quats: np.ndarray) -> np.ndarray:
    q = np.asarray(quats, dtype=np.float64)
    norms = np.linalg.norm(q, axis=1, keepdims=True)
    safe = np.where(norms > 1e-12, norms, 1.0)
    out = np.where(norms > 1e-12, q / safe, np.array([1.0, 0.0, 0.0, 0.0]))
    # Canonical hemisphere with w >= 0 for unique SPZ v2 first-three reconstruction.
    flip = out[:, 0] < 0
    out[flip] = -out[flip]
    return out


def _encode_fixed24(values: np.ndarray, fractional_bits: int) -> bytes:
    scale = float(1 << fractional_bits)
    q = np.clip(np.rint(values * scale), -(1 << 23), (1 << 23) - 1).astype(np.int32)
    u = (q & 0xFFFFFF).astype(np.uint32)
    b0 = (u & 0xFF).astype(np.uint8)
    b1 = ((u >> 8) & 0xFF).astype(np.uint8)
    b2 = ((u >> 16) & 0xFF).astype(np.uint8)
    packed = np.stack([b0, b1, b2], axis=-1)
    return packed.tobytes()


def _decode_fixed24(raw: memoryview, count: int, fractional_bits: int) -> np.ndarray:
    arr = np.frombuffer(raw, dtype=np.uint8, count=count * 9).reshape(count, 3, 3).astype(np.int32)
    u = arr[..., 0] | (arr[..., 1] << 8) | (arr[..., 2] << 16)
    signed = np.where(u >= 0x800000, u - 0x1000000, u)
    return (signed.astype(np.float32)) / float(1 << fractional_bits)


def _quantize_sh_bytes(shN: np.ndarray, sh_degree: int) -> bytes:
    """Quantize higher-order SH coefficients to Niantic SPZ v2 bucketed uint8 bytes.

    shN shape is (N, K, 3); SPZ stores per-point interleaved [band0_rgb, band1_rgb, ...].
    Degree-1 (first 3 bands) uses 5-bit buckets (step 8); degrees 2-3 use 4-bit (step 16).
    """
    dim = SH_DEGREE_TO_DIM[sh_degree]
    arr = np.asarray(shN[:, :dim, :], dtype=np.float64)
    # Build per-band bucket sizes: 8 for first 3 bands, 16 for remaining bands.
    buckets = np.full((1, dim, 1), 16.0, dtype=np.float64)
    buckets[:, : min(3, dim), :] = 8.0
    scaled = np.rint((arr * 128.0 + 128.0) / buckets) * buckets
    quantized = np.clip(scaled, 0.0, 255.0).astype(np.uint8)
    return quantized.tobytes()


def _decode_v3_rotations(raw: memoryview, count: int) -> np.ndarray:
    """Decode SPZ v3 smallest-three 32-bit packed quaternions into (N, 4) (w, x, y, z)."""
    words = np.frombuffer(raw, dtype="<u4", count=count)
    largest_idx = (words & 0x3).astype(np.int32)
    inv_sqrt2 = 1.0 / np.sqrt(2.0)
    comps = np.zeros((count, 4), dtype=np.float64)
    # SPZ v3 stores components in (x, y, z, w) index order; unpack 3 x 10-bit signed fields.
    shift = 2
    vals = []
    for _ in range(3):
        mag = ((words >> shift) & 0x1FF).astype(np.float64) / 511.0 * inv_sqrt2
        neg = ((words >> (shift + 9)) & 0x1) != 0
        vals.append(np.where(neg, -mag, mag))
        shift += 10
    for i in range(count):
        li = int(largest_idx[i])
        k = 0
        sum_sq = 0.0
        for c in range(4):
            if c == li:
                continue
            v = float(vals[k][i])
            comps[i, c] = v
            sum_sq += v * v
            k += 1
        comps[i, li] = np.sqrt(max(0.0, 1.0 - sum_sq))
    # Convert from (x, y, z, w) to canonical (w, x, y, z).
    return np.stack([comps[:, 3], comps[:, 0], comps[:, 1], comps[:, 2]], axis=-1).astype(
        np.float32
    )


def pack_spz(
    cloud: SplatCloud,
    *,
    fractional_bits: int = 12,
    antialiased: bool = True,
    sh_degree: int | None = None,
    compresslevel: int = 6,
) -> bytes:
    """Serialize a `SplatCloud` into standard gzipped Niantic SPZ v2 bytes."""
    n = cloud.count
    target_degree = cloud.sh_degree if sh_degree is None else int(sh_degree)
    if target_degree not in SH_DEGREE_TO_DIM:
        raise ValueError(f"Unsupported SH degree: {target_degree}")
    if target_degree > 0 and (
        cloud.shN is None or cloud.shN.shape[1] < SH_DEGREE_TO_DIM[target_degree]
    ):
        target_degree = cloud.sh_degree

    flags = SPZ_FLAG_ANTIALIASED if antialiased else 0
    header = SPZ_HEADER.pack(SPZ_MAGIC, SPZ_VERSION, n, target_degree, fractional_bits, flags, 0)

    pos_bytes = _encode_fixed24(cloud.means.astype(np.float64), fractional_bits)
    alphas = np.clip(np.rint(_sigmoid(cloud.opacities.astype(np.float64)) * 255.0), 0, 255).astype(
        np.uint8
    )
    colors = np.clip(
        np.rint((cloud.sh0.astype(np.float64) * SPZ_COLOR_SCALE + 0.5) * 255.0), 0, 255
    ).astype(np.uint8)
    scales = np.clip(np.rint((cloud.scales.astype(np.float64) + 10.0) * 16.0), 0, 255).astype(
        np.uint8
    )
    q = _normalize_quats(cloud.quats)
    rot_xyz = np.clip(np.rint(q[:, 1:4] * 127.5 + 127.5), 0, 255).astype(np.uint8)

    chunks = [
        header,
        pos_bytes,
        alphas.tobytes(),
        colors.tobytes(),
        scales.tobytes(),
        rot_xyz.tobytes(),
    ]
    if target_degree > 0 and cloud.shN is not None:
        chunks.append(_quantize_sh_bytes(cloud.shN, target_degree))

    raw = b"".join(chunks)
    return gzip.compress(raw, compresslevel=compresslevel, mtime=0)


def unpack_spz(payload: bytes) -> SplatCloud:
    """Deserialize gzipped Niantic SPZ v2 (or v3) bytes into a `SplatCloud`."""
    raw = gzip.decompress(payload) if payload[:2] == b"\x1f\x8b" else payload
    if len(raw) < SPZ_HEADER.size:
        raise ValueError("Truncated SPZ header")
    magic, version, count, sh_degree, fractional_bits, _flags, _reserved = SPZ_HEADER.unpack_from(
        raw, 0
    )
    if magic != SPZ_MAGIC:
        raise ValueError(f"Invalid SPZ magic: 0x{magic:08x}")
    if version not in (2, 3):
        raise ValueError(f"Unsupported SPZ version: {version}")
    if sh_degree not in SH_DEGREE_TO_DIM:
        raise ValueError(f"Unsupported SPZ sh_degree: {sh_degree}")

    view = memoryview(raw)
    offset = SPZ_HEADER.size

    pos_len = count * 9
    means = _decode_fixed24(view[offset : offset + pos_len], count, fractional_bits)
    offset += pos_len

    alpha_u8 = np.frombuffer(view[offset : offset + count], dtype=np.uint8, count=count)
    opacities = _inv_sigmoid(alpha_u8.astype(np.float64) / 255.0).astype(np.float32)
    offset += count

    color_len = count * 3
    color_u8 = (
        np.frombuffer(view[offset : offset + color_len], dtype=np.uint8, count=color_len)
        .reshape(count, 3)
        .astype(np.float64)
    )
    sh0 = ((color_u8 / 255.0 - 0.5) / SPZ_COLOR_SCALE).astype(np.float32)
    offset += color_len

    scale_len = count * 3
    scale_u8 = (
        np.frombuffer(view[offset : offset + scale_len], dtype=np.uint8, count=scale_len)
        .reshape(count, 3)
        .astype(np.float64)
    )
    scales = (scale_u8 / 16.0 - 10.0).astype(np.float32)
    offset += scale_len

    if version == 2:
        rot_len = count * 3
        rot_u8 = (
            np.frombuffer(view[offset : offset + rot_len], dtype=np.uint8, count=rot_len)
            .reshape(count, 3)
            .astype(np.float64)
        )
        xyz = rot_u8 / 127.5 - 1.0
        w = np.sqrt(np.clip(1.0 - np.sum(xyz * xyz, axis=1, keepdims=True), 0.0, 1.0))
        quats = _normalize_quats(np.concatenate([w, xyz], axis=1)).astype(np.float32)
        offset += rot_len
    else:
        rot_len = count * 4
        quats = _decode_v3_rotations(view[offset : offset + rot_len], count)
        offset += rot_len

    sh_dim = SH_DEGREE_TO_DIM[sh_degree]
    shN: np.ndarray | None = None
    if sh_dim > 0:
        sh_len = count * sh_dim * 3
        if offset + sh_len > len(raw):
            raise ValueError("Truncated SPZ spherical harmonics payload")
        sh_u8 = (
            np.frombuffer(view[offset : offset + sh_len], dtype=np.uint8, count=sh_len)
            .reshape(count, sh_dim, 3)
            .astype(np.float64)
        )
        shN = ((sh_u8 - 128.0) / 128.0).astype(np.float32)

    return SplatCloud(
        means=means,
        scales=scales,
        quats=quats,
        opacities=opacities,
        sh0=sh0,
        shN=shN,
    )


def write_spz(
    path: Path,
    cloud: SplatCloud,
    *,
    fractional_bits: int = 12,
    antialiased: bool = True,
    sh_degree: int | None = None,
) -> Path:
    """Write a `SplatCloud` as a Niantic SPZ v2 file."""
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(
        pack_spz(
            cloud,
            fractional_bits=fractional_bits,
            antialiased=antialiased,
            sh_degree=sh_degree,
        )
    )
    return path


def read_spz(path: Path) -> SplatCloud:
    """Read a Niantic SPZ v2/v3 file into a `SplatCloud`."""
    return unpack_spz(path.read_bytes())


_PLY_TYPE_MAP = {
    "float": "<f4",
    "float32": "<f4",
    "double": "<f8",
    "float64": "<f8",
    "uchar": "u1",
    "uint8": "u1",
    "char": "i1",
    "int8": "i1",
    "ushort": "<u2",
    "uint16": "<u2",
    "short": "<i2",
    "int16": "<i2",
    "uint": "<u4",
    "uint32": "<u4",
    "int": "<i4",
    "int32": "<i4",
}


def read_ply(path: Path) -> SplatCloud:
    """Read a binary_little_endian 3DGS `.ply` file into a `SplatCloud`."""
    data = path.read_bytes()
    marker = b"end_header\n"
    header_end = data.find(marker)
    if header_end == -1:
        marker = b"end_header\r\n"
        header_end = data.find(marker)
    if header_end == -1:
        raise ValueError(f"Missing end_header in PLY file: {path}")

    header_lines = data[:header_end].decode("ascii").splitlines()
    vertex_count = 0
    in_vertex = False
    props: list[tuple[str, str]] = []
    for line in header_lines:
        parts = line.strip().split()
        if not parts:
            continue
        if parts[0] == "format" and parts[1] != "binary_little_endian":
            raise ValueError(f"Unsupported PLY format: {parts[1]}")
        if parts[0] == "element":
            in_vertex = parts[1] == "vertex"
            if in_vertex:
                vertex_count = int(parts[2])
        elif parts[0] == "property" and in_vertex:
            if parts[1] == "list":
                raise ValueError("List vertex properties are not supported in 3DGS PLY")
            dtype = _PLY_TYPE_MAP.get(parts[1])
            if dtype is None:
                raise ValueError(f"Unsupported PLY property type: {parts[1]}")
            props.append((parts[2], dtype))

    dtype_struct = np.dtype(props)
    body_offset = header_end + len(marker)
    expected_bytes = vertex_count * dtype_struct.itemsize
    if len(data) - body_offset < expected_bytes:
        raise ValueError(f"Truncated PLY body in {path}")
    arr = np.frombuffer(data, dtype=dtype_struct, count=vertex_count, offset=body_offset)
    names = set(arr.dtype.names or ())

    means = np.stack([arr["x"], arr["y"], arr["z"]], axis=-1).astype(np.float32)
    scales = np.stack([arr["scale_0"], arr["scale_1"], arr["scale_2"]], axis=-1).astype(np.float32)
    quats = _normalize_quats(
        np.stack([arr["rot_0"], arr["rot_1"], arr["rot_2"], arr["rot_3"]], axis=-1)
    ).astype(np.float32)
    opacities = arr["opacity"].astype(np.float32)
    sh0 = np.stack([arr["f_dc_0"], arr["f_dc_1"], arr["f_dc_2"]], axis=-1).astype(np.float32)

    rest_names = sorted(
        (name for name in names if name.startswith("f_rest_")),
        key=lambda item: int(item.split("_")[-1]),
    )
    shN: np.ndarray | None = None
    if rest_names and len(rest_names) % 3 == 0:
        # Standard 3DGS PLY stores f_rest channel-major: [R_0..R_{K-1}, G_0..G_{K-1}, B_0..B_{K-1}]
        k = len(rest_names) // 3
        flat = np.stack([arr[name] for name in rest_names], axis=-1).astype(np.float32)
        shN = flat.reshape(vertex_count, 3, k).transpose(0, 2, 1).copy()

    return SplatCloud(
        means=means,
        scales=scales,
        quats=quats,
        opacities=opacities,
        sh0=sh0,
        shN=shN,
    )


def write_ply(path: Path, cloud: SplatCloud) -> Path:
    """Write a `SplatCloud` in standard binary_little_endian 3DGS `.ply` format."""
    n = cloud.count
    has_shN = cloud.shN is not None and cloud.shN.shape[1] > 0
    k = int(cloud.shN.shape[1]) if (has_shN and cloud.shN is not None) else 0
    rest_count = k * 3

    fields: list[tuple[str, str]] = [
        ("x", "<f4"),
        ("y", "<f4"),
        ("z", "<f4"),
        ("f_dc_0", "<f4"),
        ("f_dc_1", "<f4"),
        ("f_dc_2", "<f4"),
    ]
    for i in range(rest_count):
        fields.append((f"f_rest_{i}", "<f4"))
    fields.extend(
        [
            ("opacity", "<f4"),
            ("scale_0", "<f4"),
            ("scale_1", "<f4"),
            ("scale_2", "<f4"),
            ("rot_0", "<f4"),
            ("rot_1", "<f4"),
            ("rot_2", "<f4"),
            ("rot_3", "<f4"),
        ]
    )

    header = [
        "ply",
        "format binary_little_endian 1.0",
        f"element vertex {n}",
        *(f"property float {name}" for name, _ in fields),
        "end_header",
    ]
    buf = np.empty(n, dtype=np.dtype(fields))
    buf["x"], buf["y"], buf["z"] = cloud.means[:, 0], cloud.means[:, 1], cloud.means[:, 2]
    buf["f_dc_0"], buf["f_dc_1"], buf["f_dc_2"] = cloud.sh0[:, 0], cloud.sh0[:, 1], cloud.sh0[:, 2]
    if has_shN and cloud.shN is not None:
        channel_major = cloud.shN.transpose(0, 2, 1).reshape(n, rest_count)
        for i in range(rest_count):
            buf[f"f_rest_{i}"] = channel_major[:, i]
    buf["opacity"] = cloud.opacities
    buf["scale_0"], buf["scale_1"], buf["scale_2"] = (
        cloud.scales[:, 0],
        cloud.scales[:, 1],
        cloud.scales[:, 2],
    )
    q = _normalize_quats(cloud.quats).astype(np.float32)
    buf["rot_0"], buf["rot_1"], buf["rot_2"], buf["rot_3"] = q[:, 0], q[:, 1], q[:, 2], q[:, 3]

    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(("\n".join(header) + "\n").encode("ascii") + buf.tobytes())
    return path


def load_splat(path: Path) -> SplatCloud:
    """Load a `.ply` or `.spz` 3D Gaussian Splat cloud based on file extension."""
    suffix = path.suffix.lower()
    if suffix == ".spz":
        return read_spz(path)
    if suffix == ".ply":
        return read_ply(path)
    raise ValueError(f"Unsupported splat file extension: {path.suffix}")


def decimate_splats(
    cloud: SplatCloud,
    max_count: int,
    *,
    preserve_mask: np.ndarray | None = None,
    compensate_area: bool = False,
) -> tuple[SplatCloud, np.ndarray]:
    """Importance-decimate Gaussians (`scale_proxy_decimation_v1`), returning kept indices.

    When `preserve_mask` is supplied (e.g. locked logo splats), those splats are kept
    preferentially before ranking remaining splats by `opacity * cross_sectional_area`.
    When `compensate_area` is True, unlocked surviving splats gently widen their log-scales
    by `0.5 * ln(n_unlocked / kept_unlocked)` (capped) to preserve watertight surface coverage.
    """
    n = cloud.count
    if max_count <= 0 or n <= max_count:
        return cloud, np.arange(n, dtype=np.int64)
    alpha = cloud.alpha()
    lin_scales = np.exp(np.clip(cloud.scales.astype(np.float64), -12.0, 4.0))
    # Cross-sectional area proxy = (sx * sy * sz)^(2/3)
    area = np.cbrt(lin_scales[:, 0] * lin_scales[:, 1] * lin_scales[:, 2]) ** 2
    # Deterministic tie-breaker keeps uniform sampling across equal-scale surface parts.
    tie = 1.0 + 1e-4 * np.sin(np.arange(n, dtype=np.float64) * 12.9898)
    importance = alpha * area * tie
    protected = np.zeros(n, dtype=np.bool_)
    if preserve_mask is not None:
        protected = np.asarray(preserve_mask, dtype=np.bool_)
        if len(protected) != n:
            raise ValueError("preserve_mask length must match cloud.count")
        boost = float(np.max(importance)) + 1.0 if n > 0 else 1.0
        importance = np.where(protected, importance + boost, importance)
    keep = np.argpartition(importance, n - max_count)[n - max_count :]
    keep.sort()
    scales_out = cloud.scales[keep].copy()
    if compensate_area:
        kept_protected = protected[keep]
        unlocked_before = max(int((~protected).sum()), 1)
        unlocked_after = max(int((~kept_protected).sum()), 1)
        if unlocked_after < unlocked_before:
            # Widen tangent axes modestly to maintain solid surface coverage after decimation.
            log_boost = min(0.5 * float(np.log(unlocked_before / unlocked_after)) * 0.85, 0.45)
            scales_out[~kept_protected, :2] += log_boost
    sub = SplatCloud(
        means=cloud.means[keep].copy(),
        scales=scales_out,
        quats=cloud.quats[keep].copy(),
        opacities=cloud.opacities[keep].copy(),
        sh0=cloud.sh0[keep].copy(),
        shN=cloud.shN[keep].copy() if cloud.shN is not None else None,
    )
    return sub, keep


def export_web_bundle(
    cloud: SplatCloud,
    output_dir: Path,
    *,
    labels: np.ndarray | None = None,
    membership: np.ndarray | None = None,
    locked: np.ndarray | None = None,
    num_parts: int = 1,
    desktop_max: int = 180_000,
    lite_max: int = 60_000,
    sh_degree: int = 0,
) -> dict[str, Path]:
    """Export compact desktop (`splat.spz`) and mobile-lite (`splat.lite.spz`) DC web bundles.

    Uses `scale_proxy_decimation_v1` while preferentially preserving locked-logo splats,
    carrying part labels, memberships, and lock bitsets through decimation in lockstep.
    """
    from .parts import write_parts_bin

    output_dir.mkdir(parents=True, exist_ok=True)
    desktop_cloud, desktop_idx = decimate_splats(cloud, desktop_max, preserve_mask=locked)
    lite_cloud, lite_idx = decimate_splats(
        cloud, lite_max, preserve_mask=locked, compensate_area=True
    )

    written: dict[str, Path] = {
        "desktop_spz": write_spz(output_dir / "splat.spz", desktop_cloud, sh_degree=sh_degree),
        "lite_spz": write_spz(output_dir / "splat.lite.spz", lite_cloud, sh_degree=sh_degree),
    }
    if labels is not None and membership is not None:
        written["desktop_parts"] = write_parts_bin(
            output_dir / "parts.bin",
            labels[desktop_idx],
            membership[desktop_idx],
            num_parts,
            locked[desktop_idx] if locked is not None else None,
        )
        written["lite_parts"] = write_parts_bin(
            output_dir / "parts.lite.bin",
            labels[lite_idx],
            membership[lite_idx],
            num_parts,
            locked[lite_idx] if locked is not None else None,
        )
    return written
