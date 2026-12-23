// Deterministic in-browser OKLab + 3D spatial k-means++ auto-part clustering for imported .ply/.spz splats.

import {
  dcToRgb,
  oklabToSrgbGamutClipped,
  partReferenceColor,
  rgbToHex,
  srgbToOklab,
} from '@dyedrop/colorway';
import type { Colorway, ScenePart } from '@dyedrop/schemas';
import { computeBounds, type RawSplatData } from '../viewer/loaders.js';
import type { SplatScene } from './types.js';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function describeOklabColor(L: number, a: number, b: number): string {
  const chroma = Math.hypot(a, b);
  if (chroma < 0.035) {
    if (L > 0.84) return 'Ivory';
    if (L > 0.56) return 'Stone';
    if (L > 0.3) return 'Slate';
    return 'Charcoal';
  }
  const hue = ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
  if (hue < 28 || hue >= 342) return L > 0.62 ? 'Coral' : 'Crimson';
  if (hue < 65) return L > 0.68 ? 'Amber' : 'Terracotta';
  if (hue < 112) return 'Ochre';
  if (hue < 165) return L > 0.66 ? 'Sage' : 'Forest';
  if (hue < 215) return 'Teal';
  if (hue < 275) return L > 0.64 ? 'Sky' : 'Cobalt';
  if (hue < 318) return 'Violet';
  return 'Rose';
}

/**
 * Normalize an arbitrary imported `.ply` / `.spz` onto y = 0 with unit radius,
 * cluster splats into editable color parts using OKLab + 3D spatial k-means++,
 * and synthesize ready-to-play demo colorways.
 */
export function buildSceneFromRawSplat(fileName: string, raw: RawSplatData, numParts = 5): SplatScene {
  const count = raw.count;
  const positions = raw.positions.slice();
  const scales = raw.scales.slice();

  // Compute robust bounding box (1st..99th percentile on a subsample) so far outliers don't shrink the object.
  const sampleStride = Math.max(1, Math.floor(count / 4096));
  const xs: number[] = [];
  const ys: number[] = [];
  const zs: number[] = [];
  for (let i = 0; i < count; i += sampleStride) {
    xs.push(positions[3 * i] as number);
    ys.push(positions[3 * i + 1] as number);
    zs.push(positions[3 * i + 2] as number);
  }
  xs.sort((a, b) => a - b);
  ys.sort((a, b) => a - b);
  zs.sort((a, b) => a - b);
  const lo = Math.floor(xs.length * 0.02);
  const hi = Math.max(lo, Math.floor(xs.length * 0.98) - 1);
  const cx = ((xs[lo] as number) + (xs[hi] as number)) * 0.5;
  const minY = ys[lo] as number;
  const cz = ((zs[lo] as number) + (zs[hi] as number)) * 0.5;
  const span = Math.max(
    (xs[hi] as number) - (xs[lo] as number),
    (ys[hi] as number) - minY,
    (zs[hi] as number) - (zs[lo] as number),
    1e-4,
  );
  const invScale = 1.6 / span;
  const logScaleShift = Math.log(invScale);

  for (let i = 0; i < count; i++) {
    positions[3 * i] = ((positions[3 * i] as number) - cx) * invScale;
    positions[3 * i + 1] = ((positions[3 * i + 1] as number) - minY) * invScale;
    positions[3 * i + 2] = ((positions[3 * i + 2] as number) - cz) * invScale;
    scales[3 * i] = (scales[3 * i] as number) + logScaleShift;
    scales[3 * i + 1] = (scales[3 * i + 1] as number) + logScaleShift;
    scales[3 * i + 2] = (scales[3 * i + 2] as number) + logScaleShift;
  }

  // Extract 6D feature vectors [1.5*L, 3.0*a, 3.0*b, 0.25*x, 0.30*y, 0.25*z] on a deterministic subsample.
  const k = Math.max(2, Math.min(numParts, Math.floor(count / 20) || 2));
  const maxFit = Math.min(count, 6000);
  const fitStride = Math.max(1, Math.floor(count / maxFit));
  const fitIndices: number[] = [];
  for (let i = 0; i < count && fitIndices.length < maxFit; i += fitStride) fitIndices.push(i);
  const m = fitIndices.length;
  const feats = new Float32Array(m * 6);
  for (let j = 0; j < m; j++) {
    const idx = fitIndices[j] as number;
    const [L, a, b] = srgbToOklab(
      dcToRgb(raw.fdc[3 * idx] as number),
      dcToRgb(raw.fdc[3 * idx + 1] as number),
      dcToRgb(raw.fdc[3 * idx + 2] as number),
    );
    feats[6 * j] = L * 1.5;
    feats[6 * j + 1] = a * 3.0;
    feats[6 * j + 2] = b * 3.0;
    feats[6 * j + 3] = (positions[3 * idx] as number) * 0.25;
    feats[6 * j + 4] = (positions[3 * idx + 1] as number) * 0.3;
    feats[6 * j + 5] = (positions[3 * idx + 2] as number) * 0.25;
  }

  // Deterministic k-means++ seeding.
  const rand = mulberry32(41);
  const centroids = new Float32Array(k * 6);
  const first = Math.floor(rand() * m);
  centroids.set(feats.subarray(first * 6, first * 6 + 6), 0);
  const minDist = new Float32Array(m).fill(Number.POSITIVE_INFINITY);

  for (let c = 1; c < k; c++) {
    let total = 0;
    for (let j = 0; j < m; j++) {
      let d2 = 0;
      for (let d = 0; d < 6; d++) {
        const diff = (feats[6 * j + d] as number) - (centroids[6 * (c - 1) + d] as number);
        d2 += diff * diff;
      }
      if (d2 < (minDist[j] as number)) minDist[j] = d2;
      total += minDist[j] as number;
    }
    let pick = rand() * total;
    let chosen = 0;
    for (let j = 0; j < m; j++) {
      pick -= minDist[j] as number;
      if (pick <= 0) {
        chosen = j;
        break;
      }
    }
    centroids.set(feats.subarray(chosen * 6, chosen * 6 + 6), c * 6);
  }

  // 14 Lloyd iterations on the subsample.
  const assign = new Uint8Array(m);
  const sums = new Float64Array(k * 6);
  const countsFit = new Int32Array(k);
  for (let iter = 0; iter < 14; iter++) {
    sums.fill(0);
    countsFit.fill(0);
    for (let j = 0; j < m; j++) {
      let bestC = 0;
      let bestD = Number.POSITIVE_INFINITY;
      for (let c = 0; c < k; c++) {
        let d2 = 0;
        for (let d = 0; d < 6; d++) {
          const diff = (feats[6 * j + d] as number) - (centroids[6 * c + d] as number);
          d2 += diff * diff;
        }
        if (d2 < bestD) {
          bestD = d2;
          bestC = c;
        }
      }
      assign[j] = bestC;
      countsFit[bestC] = (countsFit[bestC] as number) + 1;
      for (let d = 0; d < 6; d++) {
        sums[6 * bestC + d] = (sums[6 * bestC + d] as number) + (feats[6 * j + d] as number);
      }
    }
    for (let c = 0; c < k; c++) {
      const cnt = countsFit[c] as number;
      if (cnt > 0) {
        for (let d = 0; d < 6; d++) centroids[6 * c + d] = (sums[6 * c + d] as number) / cnt;
      }
    }
  }

  // Assign every Gaussian in the full cloud to its nearest OKLab+spatial centroid.
  const rawLabels = new Uint8Array(count);
  const fullCounts = new Int32Array(k);
  for (let i = 0; i < count; i++) {
    const [L, a, b] = srgbToOklab(
      dcToRgb(raw.fdc[3 * i] as number),
      dcToRgb(raw.fdc[3 * i + 1] as number),
      dcToRgb(raw.fdc[3 * i + 2] as number),
    );
    const f0 = L * 1.5;
    const f1 = a * 3.0;
    const f2 = b * 3.0;
    const f3 = (positions[3 * i] as number) * 0.25;
    const f4 = (positions[3 * i + 1] as number) * 0.3;
    const f5 = (positions[3 * i + 2] as number) * 0.25;

    let bestC = 0;
    let bestD = Number.POSITIVE_INFINITY;
    for (let c = 0; c < k; c++) {
      const d0 = f0 - (centroids[6 * c] as number);
      const d1 = f1 - (centroids[6 * c + 1] as number);
      const d2 = f2 - (centroids[6 * c + 2] as number);
      const d3 = f3 - (centroids[6 * c + 3] as number);
      const d4 = f4 - (centroids[6 * c + 4] as number);
      const d5 = f5 - (centroids[6 * c + 5] as number);
      const dist = d0 * d0 + d1 * d1 + d2 * d2 + d3 * d3 + d4 * d4 + d5 * d5;
      if (dist < bestD) {
        bestD = dist;
        bestC = c;
      }
    }
    rawLabels[i] = bestC;
    fullCounts[bestC] = (fullCounts[bestC] as number) + 1;
  }

  // Sort parts largest-first so part 0 is always the primary surface.
  const order = Array.from({ length: k }, (_, c) => c)
    .filter((c) => (fullCounts[c] as number) > 0)
    .sort((a, b) => (fullCounts[b] as number) - (fullCounts[a] as number));
  const remap = new Uint8Array(k);
  order.forEach((oldC, newL) => {
    remap[oldC] = newL;
  });

  const labels = new Uint8Array(count);
  for (let i = 0; i < count; i++) labels[i] = remap[rawLabels[i] as number] as number;
  const membership = new Uint8Array(count).fill(255);
  const locked = new Uint8Array(count);

  const usedNames = new Map<string, number>();
  const parts: ScenePart[] = order.map((oldC, newL) => {
    const ref = partReferenceColor(raw.fdc, raw.opacities, labels, membership, newL);
    const colorWord = describeOklabColor(ref[0], ref[1], ref[2]);
    const role = newL === 0 ? 'Body' : newL === 1 ? 'Panel' : newL === 2 ? 'Trim' : 'Accent';
    const baseName = `${colorWord} ${role}`;
    const seen = (usedNames.get(baseName) ?? 0) + 1;
    usedNames.set(baseName, seen);
    const name = seen > 1 ? `${baseName} ${seen}` : baseName;
    return {
      id: `part-${newL}`,
      label: newL,
      name,
      locked: false,
      source: 'auto',
      ref_oklab: ref,
      gaussian_count: fullCounts[oldC] as number,
    };
  });

  const primary = parts[0] as ScenePart;
  const secondary = parts[1] ?? primary;
  const primaryHex = rgbToHex(
    ...oklabToSrgbGamutClipped(
      primary.ref_oklab[0] as number,
      primary.ref_oklab[1] as number,
      primary.ref_oklab[2] as number,
    ),
  );

  const makeCw = (id: string, name: string, edits: Record<string, string>, isOrig = false): Colorway => ({
    id,
    name,
    is_original: isOrig,
    is_concept: !isOrig,
    spec: {
      version: 1,
      parts: Object.fromEntries(Object.entries(edits).map(([pid, hex]) => [pid, { hex }])),
    },
    swatch_hex: Object.values(edits)[0] ?? primaryHex,
  });

  const colorways: Colorway[] = [
    makeCw('original', 'Original', {}, true),
    makeCw('cobalt', 'Cobalt', { [primary.id]: '#1F5696', [secondary.id]: '#173A66' }),
    makeCw('volt', 'Volt', { [primary.id]: '#C6F135', [secondary.id]: '#26282C' }),
    makeCw('moss', 'Moss', { [primary.id]: '#56754B', [secondary.id]: '#E6DEC8' }),
    makeCw('orchid', 'Orchid', { [primary.id]: '#8C58CE', [secondary.id]: '#F0B8D8' }),
  ];

  const cleanTitle =
    fileName
      .replace(/\.(ply|spz)$/i, '')
      .replace(/[_-]+/g, ' ')
      .trim() || 'Imported Splat';
  const { center, radius, height, footprint } = computeBounds(positions, count);

  return {
    id: `import-${Date.now().toString(36)}`,
    name: cleanTitle,
    count,
    positions,
    scales,
    quats: raw.quats,
    opacities: raw.opacities,
    fdc: raw.fdc,
    labels,
    membership,
    locked,
    height,
    radius,
    center,
    footprint,
    parts,
    colorways,
    note: `Imported ${fileName} · ${parts.length} experimental OKLab color groups (by color, not semantic parts)`,
  };
}
