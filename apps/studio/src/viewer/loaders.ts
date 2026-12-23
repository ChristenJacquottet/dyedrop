// Browser-native 3D Gaussian Splat loaders: Niantic SPZ v2/v3, 3DGS binary/ASCII PLY, and DDPL parts.bin.

import type { Colorway, ScenePart } from '@dyedrop/schemas';
import type { SplatScene } from '../scene/types.js';

export interface RawSplatData {
  count: number;
  positions: Float32Array; // 3 * count
  scales: Float32Array; // 3 * count (log-scales)
  quats: Float32Array; // 4 * count (w, x, y, z)
  opacities: Float32Array; // count (alpha in [0, 1])
  fdc: Float32Array; // 3 * count (SH DC coefficients)
}

export interface ParsedPartsBin {
  version: number;
  count: number;
  numParts: number;
  labels: Uint8Array;
  membership: Uint8Array;
  locked: Uint8Array;
}

const SPZ_MAGIC = 0x5053474e; // "NGSP" little-endian
const SPZ_COLOR_SCALE = 0.15;
const SH_C0 = 0.28209479177387814;

function sigmoid(x: number): number {
  if (x >= 20) return 1;
  if (x <= -20) return 0;
  return 1 / (1 + Math.exp(-x));
}

async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  if (bytes.length < 2 || bytes[0] !== 0x1f || bytes[1] !== 0x8b) return bytes;
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('This browser does not support gzip decompression for .spz files.');
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const stream = new Blob([copy.buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
  const buffer = await new Response(stream).arrayBuffer();
  return new Uint8Array(buffer);
}

/** Parse a Niantic SPZ v2 or v3 file into normalized 3DGS arrays. */
export async function parseSpz(buffer: ArrayBuffer): Promise<RawSplatData> {
  const raw = await gunzip(new Uint8Array(buffer));
  if (raw.byteLength < 16) throw new Error('Truncated SPZ header');
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const magic = view.getUint32(0, true);
  if (magic !== SPZ_MAGIC) throw new Error('Invalid SPZ file magic');
  const version = view.getUint32(4, true);
  if (version !== 2 && version !== 3) throw new Error(`Unsupported SPZ version: ${version}`);
  const count = view.getUint32(8, true);
  const fractionalBits = view.getUint8(13);
  const posScale = 1 / (1 << fractionalBits);

  let offset = 16;
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count * 3; i++) {
    const b0 = raw[offset++] as number;
    const b1 = raw[offset++] as number;
    const b2 = raw[offset++] as number;
    let fixed = b0 | (b1 << 8) | (b2 << 16);
    if (fixed & 0x800000) fixed -= 0x1000000;
    positions[i] = fixed * posScale;
  }

  const opacities = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    opacities[i] = (raw[offset++] as number) / 255;
  }

  const fdc = new Float32Array(count * 3);
  for (let i = 0; i < count * 3; i++) {
    fdc[i] = ((raw[offset++] as number) / 255 - 0.5) / SPZ_COLOR_SCALE;
  }

  const scales = new Float32Array(count * 3);
  for (let i = 0; i < count * 3; i++) {
    scales[i] = (raw[offset++] as number) / 16 - 10;
  }

  const quats = new Float32Array(count * 4);
  if (version === 2) {
    for (let i = 0; i < count; i++) {
      const qx = (raw[offset++] as number) / 127.5 - 1;
      const qy = (raw[offset++] as number) / 127.5 - 1;
      const qz = (raw[offset++] as number) / 127.5 - 1;
      const w2 = Math.max(0, 1 - qx * qx - qy * qy - qz * qz);
      const qw = Math.sqrt(w2);
      const norm = Math.hypot(qw, qx, qy, qz) || 1;
      quats[4 * i] = qw / norm;
      quats[4 * i + 1] = qx / norm;
      quats[4 * i + 2] = qy / norm;
      quats[4 * i + 3] = qz / norm;
    }
  } else {
    const invSqrt2 = 1 / Math.SQRT2;
    const tmp = [0, 0, 0, 0];
    for (let i = 0; i < count; i++) {
      const word = view.getUint32(offset, true);
      offset += 4;
      const largest = word & 0x3;
      let shift = 2;
      let sumSq = 0;
      for (let c = 0; c < 4; c++) {
        if (c === largest) continue;
        const mag = (((word >>> shift) & 0x1ff) / 511) * invSqrt2;
        const neg = ((word >>> (shift + 9)) & 0x1) !== 0;
        const val = neg ? -mag : mag;
        tmp[c] = val;
        sumSq += val * val;
        shift += 10;
      }
      tmp[largest] = Math.sqrt(Math.max(0, 1 - sumSq));
      // SPZ v3 stores (x, y, z, w); reorder to canonical (w, x, y, z).
      const qw = tmp[3] as number;
      const qx = tmp[0] as number;
      const qy = tmp[1] as number;
      const qz = tmp[2] as number;
      const norm = Math.hypot(qw, qx, qy, qz) || 1;
      quats[4 * i] = qw / norm;
      quats[4 * i + 1] = qx / norm;
      quats[4 * i + 2] = qy / norm;
      quats[4 * i + 3] = qz / norm;
    }
  }

  return { count, positions, scales, quats, opacities, fdc };
}

const PLY_SIZES: Record<string, number> = {
  char: 1,
  int8: 1,
  uchar: 1,
  uint8: 1,
  short: 2,
  int16: 2,
  ushort: 2,
  uint16: 2,
  int: 4,
  int32: 4,
  uint: 4,
  uint32: 4,
  float: 4,
  float32: 4,
  double: 8,
  float64: 8,
};

function readPlyScalar(view: DataView, offset: number, type: string): number {
  switch (type) {
    case 'float':
    case 'float32':
      return view.getFloat32(offset, true);
    case 'double':
    case 'float64':
      return view.getFloat64(offset, true);
    case 'uchar':
    case 'uint8':
      return view.getUint8(offset);
    case 'char':
    case 'int8':
      return view.getInt8(offset);
    case 'ushort':
    case 'uint16':
      return view.getUint16(offset, true);
    case 'short':
    case 'int16':
      return view.getInt16(offset, true);
    case 'uint':
    case 'uint32':
      return view.getUint32(offset, true);
    case 'int':
    case 'int32':
      return view.getInt32(offset, true);
    default:
      return 0;
  }
}

/** Parse a standard 3DGS binary_little_endian (or ASCII) `.ply` file. */
export function parsePly(buffer: ArrayBuffer): RawSplatData {
  const bytes = new Uint8Array(buffer);
  const probeLen = Math.min(bytes.byteLength, 32768);
  const headerProbe = new TextDecoder('ascii').decode(bytes.subarray(0, probeLen));
  const endMarker = headerProbe.indexOf('end_header\n');
  const endMarkerCr = headerProbe.indexOf('end_header\r\n');
  const headerEnd =
    endMarker !== -1
      ? endMarker + 'end_header\n'.length
      : endMarkerCr !== -1
        ? endMarkerCr + 'end_header\r\n'.length
        : -1;
  if (headerEnd === -1) throw new Error('Invalid PLY file: missing end_header');

  const lines = headerProbe.slice(0, headerEnd).split(/\r?\n/);
  let format = 'binary_little_endian';
  let count = 0;
  let inVertex = false;
  const props: { name: string; type: string; offset: number; size: number }[] = [];
  let stride = 0;

  for (const rawLine of lines) {
    const parts = rawLine.trim().split(/\s+/);
    if (!parts[0]) continue;
    if (parts[0] === 'format' && parts[1]) format = parts[1];
    else if (parts[0] === 'element') {
      inVertex = parts[1] === 'vertex';
      if (inVertex) count = Number(parts[2] ?? 0);
    } else if (parts[0] === 'property' && inVertex) {
      if (parts[1] === 'list') throw new Error('List vertex properties are unsupported in 3DGS PLY');
      const type = parts[1] ?? 'float';
      const name = parts[2] ?? '';
      const size = PLY_SIZES[type];
      if (!size) throw new Error(`Unsupported PLY property type: ${type}`);
      props.push({ name, type, offset: stride, size });
      stride += size;
    }
  }
  if (count <= 0) throw new Error('PLY file contains no vertices');

  const propByName = new Map(props.map((p, idx) => [p.name, { ...p, idx }]));
  const positions = new Float32Array(count * 3);
  const scales = new Float32Array(count * 3);
  const quats = new Float32Array(count * 4);
  const opacities = new Float32Array(count);
  const fdc = new Float32Array(count * 3);

  const hasScale = propByName.has('scale_0') && propByName.has('scale_1') && propByName.has('scale_2');
  const hasRot =
    propByName.has('rot_0') && propByName.has('rot_1') && propByName.has('rot_2') && propByName.has('rot_3');
  const hasDc = propByName.has('f_dc_0') && propByName.has('f_dc_1') && propByName.has('f_dc_2');
  const hasRgb = propByName.has('red') && propByName.has('green') && propByName.has('blue');
  const hasOpacity = propByName.has('opacity');

  if (format === 'ascii') {
    const body = new TextDecoder('ascii').decode(bytes.subarray(headerEnd));
    const rows = body.trim().split(/\r?\n/);
    const get = (cols: string[], name: string, fallback: number) => {
      const p = propByName.get(name);
      return p ? Number(cols[p.idx] ?? fallback) : fallback;
    };
    for (let i = 0; i < Math.min(count, rows.length); i++) {
      const cols = (rows[i] as string).trim().split(/\s+/);
      positions[3 * i] = get(cols, 'x', 0);
      positions[3 * i + 1] = get(cols, 'y', 0);
      positions[3 * i + 2] = get(cols, 'z', 0);
      if (hasScale) {
        scales[3 * i] = get(cols, 'scale_0', -4.2);
        scales[3 * i + 1] = get(cols, 'scale_1', -4.2);
        scales[3 * i + 2] = get(cols, 'scale_2', -4.2);
      } else {
        scales[3 * i] = scales[3 * i + 1] = scales[3 * i + 2] = -4.2;
      }
      if (hasRot) {
        const qw = get(cols, 'rot_0', 1);
        const qx = get(cols, 'rot_1', 0);
        const qy = get(cols, 'rot_2', 0);
        const qz = get(cols, 'rot_3', 0);
        const norm = Math.hypot(qw, qx, qy, qz) || 1;
        quats[4 * i] = qw / norm;
        quats[4 * i + 1] = qx / norm;
        quats[4 * i + 2] = qy / norm;
        quats[4 * i + 3] = qz / norm;
      } else {
        quats[4 * i] = 1;
      }
      opacities[i] = hasOpacity ? sigmoid(get(cols, 'opacity', 2.5)) : 0.92;
      if (hasDc) {
        fdc[3 * i] = get(cols, 'f_dc_0', 0);
        fdc[3 * i + 1] = get(cols, 'f_dc_1', 0);
        fdc[3 * i + 2] = get(cols, 'f_dc_2', 0);
      } else if (hasRgb) {
        const r = get(cols, 'red', 180) / 255;
        const g = get(cols, 'green', 180) / 255;
        const b = get(cols, 'blue', 180) / 255;
        fdc[3 * i] = (r - 0.5) / SH_C0;
        fdc[3 * i + 1] = (g - 0.5) / SH_C0;
        fdc[3 * i + 2] = (b - 0.5) / SH_C0;
      }
    }
    return { count, positions, scales, quats, opacities, fdc };
  }

  if (format !== 'binary_little_endian') {
    throw new Error(`Unsupported PLY format: ${format}`);
  }
  const view = new DataView(buffer, headerEnd);
  if (view.byteLength < count * stride) throw new Error('Truncated binary PLY body');

  const pX = propByName.get('x');
  const pY = propByName.get('y');
  const pZ = propByName.get('z');
  if (!pX || !pY || !pZ) throw new Error('PLY file missing x/y/z coordinates');

  const pS0 = propByName.get('scale_0');
  const pS1 = propByName.get('scale_1');
  const pS2 = propByName.get('scale_2');
  const pR0 = propByName.get('rot_0');
  const pR1 = propByName.get('rot_1');
  const pR2 = propByName.get('rot_2');
  const pR3 = propByName.get('rot_3');
  const pOp = propByName.get('opacity');
  const pD0 = propByName.get('f_dc_0');
  const pD1 = propByName.get('f_dc_1');
  const pD2 = propByName.get('f_dc_2');
  const pRed = propByName.get('red');
  const pGrn = propByName.get('green');
  const pBlu = propByName.get('blue');

  for (let i = 0; i < count; i++) {
    const base = i * stride;
    positions[3 * i] = readPlyScalar(view, base + pX.offset, pX.type);
    positions[3 * i + 1] = readPlyScalar(view, base + pY.offset, pY.type);
    positions[3 * i + 2] = readPlyScalar(view, base + pZ.offset, pZ.type);

    if (pS0 && pS1 && pS2) {
      scales[3 * i] = readPlyScalar(view, base + pS0.offset, pS0.type);
      scales[3 * i + 1] = readPlyScalar(view, base + pS1.offset, pS1.type);
      scales[3 * i + 2] = readPlyScalar(view, base + pS2.offset, pS2.type);
    } else {
      scales[3 * i] = scales[3 * i + 1] = scales[3 * i + 2] = -4.2;
    }

    if (pR0 && pR1 && pR2 && pR3) {
      const qw = readPlyScalar(view, base + pR0.offset, pR0.type);
      const qx = readPlyScalar(view, base + pR1.offset, pR1.type);
      const qy = readPlyScalar(view, base + pR2.offset, pR2.type);
      const qz = readPlyScalar(view, base + pR3.offset, pR3.type);
      const norm = Math.hypot(qw, qx, qy, qz) || 1;
      quats[4 * i] = qw / norm;
      quats[4 * i + 1] = qx / norm;
      quats[4 * i + 2] = qy / norm;
      quats[4 * i + 3] = qz / norm;
    } else {
      quats[4 * i] = 1;
    }

    opacities[i] = pOp ? sigmoid(readPlyScalar(view, base + pOp.offset, pOp.type)) : 0.92;

    if (pD0 && pD1 && pD2) {
      fdc[3 * i] = readPlyScalar(view, base + pD0.offset, pD0.type);
      fdc[3 * i + 1] = readPlyScalar(view, base + pD1.offset, pD1.type);
      fdc[3 * i + 2] = readPlyScalar(view, base + pD2.offset, pD2.type);
    } else if (pRed && pGrn && pBlu) {
      const r = readPlyScalar(view, base + pRed.offset, pRed.type) / 255;
      const g = readPlyScalar(view, base + pGrn.offset, pGrn.type) / 255;
      const b = readPlyScalar(view, base + pBlu.offset, pBlu.type) / 255;
      fdc[3 * i] = (r - 0.5) / SH_C0;
      fdc[3 * i + 1] = (g - 0.5) / SH_C0;
      fdc[3 * i + 2] = (b - 0.5) / SH_C0;
    }
  }
  return { count, positions, scales, quats, opacities, fdc };
}

/** Parse a DDPL v1 or v2 `parts.bin` file, failing closed on any truncated or malformed tail. */
export function parsePartsBin(buffer: ArrayBuffer): ParsedPartsBin {
  if (buffer.byteLength < 12) throw new Error('Truncated DDPL parts.bin header');
  const bytes = new Uint8Array(buffer);
  if (bytes[0] !== 0x44 || bytes[1] !== 0x44 || bytes[2] !== 0x50 || bytes[3] !== 0x4c) {
    throw new Error('Invalid DDPL magic');
  }
  const view = new DataView(buffer);
  const version = view.getUint16(4, true);
  if (version !== 1 && version !== 2) throw new Error(`Unsupported DDPL version: ${version}`);
  const count = view.getUint32(6, true);
  const numParts = view.getUint16(10, true);
  if (numParts < 1 || numParts > 255) throw new Error(`Invalid DDPL num_parts: ${numParts}`);

  const baseEnd = 12 + 2 * count;
  const bitBytes = Math.ceil(count / 8);
  const locked = new Uint8Array(count);

  if (version === 1) {
    if (buffer.byteLength !== baseEnd) {
      throw new Error(
        `Malformed DDPL v1 payload length: expected ${baseEnd} bytes, got ${buffer.byteLength}`,
      );
    }
  } else {
    const expectedV2 = baseEnd + bitBytes;
    if (buffer.byteLength !== expectedV2) {
      throw new Error(
        `Truncated or malformed DDPL v2 lock bitset: expected ${expectedV2} bytes, got ${buffer.byteLength}`,
      );
    }
    for (let i = 0; i < count; i++) {
      const byte = bytes[baseEnd + (i >> 3)] as number;
      locked[i] = (byte >>> (i & 7)) & 1;
    }
  }

  const labels = new Uint8Array(buffer, 12, count).slice();
  const membership = new Uint8Array(buffer, 12 + count, count).slice();
  return { version, count, numParts, labels, membership, locked };
}

interface ProductManifestJson {
  id: string;
  name: string;
  category: string;
  source_kind?: string;
  gaussian_count: number;
  lite_gaussian_count?: number;
  files: { splat: string; splat_lite?: string; parts: string; parts_lite?: string };
  parts: ScenePart[];
  colorways: Colorway[];
}

export function computeBounds(
  positions: Float32Array,
  count: number,
): {
  center: [number, number, number];
  radius: number;
  height: Float32Array;
  footprint: [number, number];
} {
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < count; i++) {
    const x = positions[3 * i] as number;
    const y = positions[3 * i + 1] as number;
    const z = positions[3 * i + 2] as number;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  const spanY = Math.max(maxY - minY, 1e-5);
  const height = new Float32Array(count);
  let maxR2 = 0;
  for (let i = 0; i < count; i++) {
    const dx = (positions[3 * i] as number) - cx;
    const dy = (positions[3 * i + 1] as number) - cy;
    const dz = (positions[3 * i + 2] as number) - cz;
    const r2 = dx * dx + dy * dy + dz * dz;
    if (r2 > maxR2) maxR2 = r2;
    height[i] = Math.min(1, Math.max(0, ((positions[3 * i + 1] as number) - minY) / spanY));
  }
  const radius = Math.max(Math.sqrt(maxR2), 0.1);
  return {
    center: [cx, cy, cz],
    radius,
    height,
    footprint: [Math.max((maxX - minX) * 0.65, 0.3), Math.max((maxZ - minZ) * 0.65, 0.3)],
  };
}

/** Fetch and assemble one of the bundled procedural 3DGS `.spz` + `parts.bin` demos (desktop or lite). */
export async function loadPrebakedDemo(
  slug: string,
  options: { baseUrl?: string; preferLite?: boolean } = {},
): Promise<SplatScene> {
  const baseUrl = options.baseUrl ?? './demos';
  const root = `${baseUrl}/${slug}`;
  const manifestRes = await fetch(`${root}/product.json`);
  if (!manifestRes.ok) throw new Error(`Demo manifest unavailable (${manifestRes.status})`);
  const manifest = (await manifestRes.json()) as ProductManifestJson;

  const useLite = Boolean(options.preferLite && manifest.files.splat_lite && manifest.files.parts_lite);
  const splatFile = useLite ? (manifest.files.splat_lite as string) : manifest.files.splat;
  const partsFile = useLite ? (manifest.files.parts_lite as string) : manifest.files.parts;

  const [spzBuf, partsBuf] = await Promise.all([
    fetch(`${root}/${splatFile}`).then((r) => {
      if (!r.ok) throw new Error(`Demo splat unavailable (${r.status})`);
      return r.arrayBuffer();
    }),
    fetch(`${root}/${partsFile}`).then((r) => {
      if (!r.ok) throw new Error(`Demo parts unavailable (${r.status})`);
      return r.arrayBuffer();
    }),
  ]);

  const raw = await parseSpz(spzBuf);
  const parsedParts = parsePartsBin(partsBuf);
  if (raw.count !== parsedParts.count) {
    throw new Error('Demo splat count mismatch with parts.bin');
  }
  // Recount per-part counts when running the decimated lite bundle so swatch weights stay accurate.
  const partCounts = new Map<number, number>();
  for (let i = 0; i < parsedParts.count; i++) {
    const lbl = parsedParts.labels[i] as number;
    partCounts.set(lbl, (partCounts.get(lbl) ?? 0) + 1);
  }
  const parts: ScenePart[] = manifest.parts.map((p) => ({
    ...p,
    gaussian_count: partCounts.get(p.label) ?? p.gaussian_count,
  }));

  const { center, radius, height, footprint } = computeBounds(raw.positions, raw.count);
  const tier = useLite ? 'lite' : 'desktop';
  return {
    id: manifest.id,
    name: manifest.name,
    count: raw.count,
    positions: raw.positions,
    scales: raw.scales,
    quats: raw.quats,
    opacities: raw.opacities,
    fdc: raw.fdc,
    labels: parsedParts.labels,
    membership: parsedParts.membership,
    locked: parsedParts.locked,
    height,
    radius,
    center,
    footprint,
    parts,
    colorways: manifest.colorways,
    note: `Procedural 3DGS Demo · ${tier} .spz (${(spzBuf.byteLength / 1024).toFixed(0)} KB) · no CUDA or server required`,
  };
}
