// OKShift v1: shading-preserving recolor of Gaussian colors. Normative: SPEC.md §11.3–11.4.

import { type Oklab, oklabToSrgbGamutClipped, type Rgb, srgbToOklab } from './oklab.js';

/** Zeroth-order spherical-harmonic constant: display rgb = 0.5 + SH_C0 * f_dc. */
export const SH_C0 = 0.28209479177387814;
/** How much of a Gaussian's chroma deviation from its part's reference survives a recolor. */
export const K_TEX = 0.25;
/** How strongly higher-order SH is pulled to grey inside an edited part. */
export const SH_DESATURATE = 0.8;

export type LightnessMode = 'match' | 'keep';

export interface RecolorParams {
  /** The part's reference color (§11.3). */
  ref: Oklab;
  /** The target color. */
  target: Oklab;
  lightness: LightnessMode;
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

export function dcToRgb(fdc: number): number {
  return clamp(0.5 + SH_C0 * fdc, 0, 1);
}

export function rgbToDc(rgb: number): number {
  return (rgb - 0.5) / SH_C0;
}

/** Full-strength recolor of one display color (membership 1). */
export function recolorRgb(r: number, g: number, b: number, p: RecolorParams): Rgb {
  const [cL, ca, cb] = srgbToOklab(r, g, b);
  const [refL, refA, refB] = p.ref;
  const [tL, tA, tB] = p.target;
  let L2: number;
  if (p.lightness === 'match') {
    const ratio = clamp(cL / Math.max(refL, 0.08), 0.4, 1.6);
    L2 = clamp(tL * ratio, 0, 1);
  } else {
    L2 = cL;
  }
  const shade = clamp(L2 / Math.max(tL, 0.05), 0.5, 1.2);
  const a2 = tA * shade + (ca - refA) * K_TEX;
  const b2 = tB * shade + (cb - refB) * K_TEX;
  return oklabToSrgbGamutClipped(L2, a2, b2);
}

/**
 * Recolor one Gaussian. `fdc` is its DC coefficient triple; `rest` is any number of
 * higher-order SH coefficient triples (may be empty). `m` is membership in [0,1].
 */
export function recolorGaussian(
  fdc: ArrayLike<number>,
  rest: ArrayLike<number>,
  p: RecolorParams,
  m: number,
): { fdc: Rgb; rest: number[] } {
  const d0 = fdc[0] as number;
  const d1 = fdc[1] as number;
  const d2 = fdc[2] as number;
  const rgb2 = recolorRgb(dcToRgb(d0), dcToRgb(d1), dcToRgb(d2), p);
  const outDc: Rgb = [
    d0 + (rgbToDc(rgb2[0]) - d0) * m,
    d1 + (rgbToDc(rgb2[1]) - d1) * m,
    d2 + (rgbToDc(rgb2[2]) - d2) * m,
  ];
  const outRest = new Array<number>(rest.length);
  const k = SH_DESATURATE * m;
  for (let i = 0; i + 2 < rest.length; i += 3) {
    const x = rest[i] as number;
    const y = rest[i + 1] as number;
    const z = rest[i + 2] as number;
    const grey = (x + y + z) / 3;
    outRest[i] = x + (grey - x) * k;
    outRest[i + 1] = y + (grey - y) * k;
    outRest[i + 2] = z + (grey - z) * k;
  }
  return { fdc: outDc, rest: outRest };
}

/**
 * Reference color of a part (§11.3): the opacity-weighted median of L, a and b, each
 * taken separately, over Gaussians with membership ≥ 0.5 and opacity ≥ 0.1.
 * The weighted median is the smallest value whose cumulative weight reaches half the total.
 */
export function partReferenceColor(
  fdc: ArrayLike<number>,
  opacity: ArrayLike<number> | null,
  labels: ArrayLike<number>,
  membership: ArrayLike<number>,
  label: number,
): Oklab {
  const Ls: number[] = [];
  const As: number[] = [];
  const Bs: number[] = [];
  const ws: number[] = [];
  for (let i = 0; i < labels.length; i++) {
    if (labels[i] !== label || (membership[i] as number) < 128) continue;
    const w = opacity ? (opacity[i] as number) : 1;
    if (w < 0.1) continue;
    const [L, a, b] = srgbToOklab(
      dcToRgb(fdc[3 * i] as number),
      dcToRgb(fdc[3 * i + 1] as number),
      dcToRgb(fdc[3 * i + 2] as number),
    );
    Ls.push(L);
    As.push(a);
    Bs.push(b);
    ws.push(w);
  }
  if (ws.length === 0) return [0.5, 0, 0];
  return [weightedMedian(Ls, ws), weightedMedian(As, ws), weightedMedian(Bs, ws)];
}

export function weightedMedian(values: ArrayLike<number>, weights: ArrayLike<number>): number {
  const order = Array.from({ length: values.length }, (_, i) => i).sort(
    (i, j) => (values[i] as number) - (values[j] as number),
  );
  let total = 0;
  for (let i = 0; i < weights.length; i++) total += weights[i] as number;
  let acc = 0;
  for (const i of order) {
    acc += weights[i] as number;
    if (acc >= total / 2) return values[i] as number;
  }
  return values[order[order.length - 1] as number] as number;
}

export interface PartEdit extends RecolorParams {
  /** Index into the per-Gaussian label array. */
  label: number;
}

/**
 * Recolor every Gaussian of a splat (DC only). Gaussians in parts without an edit are
 * copied through. `membership` is uint8 (0–255). Returns `out` (allocated if omitted).
 */
export function recolorSplatDc(
  fdc: Float32Array,
  labels: Uint8Array,
  membership: Uint8Array,
  edits: readonly PartEdit[],
  out: Float32Array = new Float32Array(fdc.length),
): Float32Array {
  const byLabel: (PartEdit | undefined)[] = [];
  for (const e of edits) byLabel[e.label] = e;
  for (let i = 0; i < labels.length; i++) {
    const o = 3 * i;
    const d0 = fdc[o] as number;
    const d1 = fdc[o + 1] as number;
    const d2 = fdc[o + 2] as number;
    const edit = byLabel[labels[i] as number];
    const m = (membership[i] as number) / 255;
    if (!edit || m === 0) {
      out[o] = d0;
      out[o + 1] = d1;
      out[o + 2] = d2;
      continue;
    }
    const rgb2 = recolorRgb(dcToRgb(d0), dcToRgb(d1), dcToRgb(d2), edit);
    out[o] = d0 + (rgbToDc(rgb2[0]) - d0) * m;
    out[o + 1] = d1 + (rgbToDc(rgb2[1]) - d1) * m;
    out[o + 2] = d2 + (rgbToDc(rgb2[2]) - d2) * m;
  }
  return out;
}
