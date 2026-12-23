// Dye sweep: the new colorway rises up the product like dye. Normative: SPEC.md §11.5.

import { type Oklab, oklabToSrgbClamped, type Rgb, srgbToOklab } from './oklab.js';
import { dcToRgb } from './okshift.js';

export const SWEEP_BAND = 0.06;
export const SWEEP_EDGE_LIGHTNESS = 0.06;
export const SWEEP_DURATION_S = 0.9;

export function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

/** Height of the dye line for eased progress u in [0,1]; runs from −β to 1 + β. */
export function sweepLevel(u: number, band: number = SWEEP_BAND): number {
  return -band + u * (1 + 2 * band);
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/**
 * Color of one Gaussian mid-sweep. `labA` is the current colorway, `labB` the next, both
 * OKLab; `h` is normalized height; `edited` is true when the Gaussian's part differs
 * between A and B; `u` is eased progress. Mixing happens in OKLab.
 */
export function dyeSweepColor(labA: Oklab, labB: Oklab, h: number, edited: boolean, u: number): Rgb {
  const level = sweepLevel(u);
  const s = smoothstep(level - SWEEP_BAND, level + SWEEP_BAND, h);
  let L = labB[0] + (labA[0] - labB[0]) * s;
  const a = labB[1] + (labA[1] - labB[1]) * s;
  const b = labB[2] + (labA[2] - labB[2]) * s;
  if (edited) L += SWEEP_EDGE_LIGHTNESS * (1 - Math.abs(2 * s - 1));
  return oklabToSrgbClamped(L, a, b);
}

/** Per-splat buffers prepared once per colorway pair and reused for every frame. */
export interface SweepBuffers {
  count: number;
  /** Display rgb of colorway A and B, 3 floats per Gaussian. */
  rgbA: Float32Array;
  rgbB: Float32Array;
  /** OKLab of colorway A and B, 3 floats per Gaussian. */
  labA: Float32Array;
  labB: Float32Array;
  /** Normalized height in [0,1]. */
  height: Float32Array;
  /** 1 where the Gaussian's part is edited by A or B. */
  edited: Uint8Array;
}

export function displayColors(fdc: Float32Array): { rgb: Float32Array; lab: Float32Array } {
  const rgb = new Float32Array(fdc.length);
  const lab = new Float32Array(fdc.length);
  for (let o = 0; o < fdc.length; o += 3) {
    const r = dcToRgb(fdc[o] as number);
    const g = dcToRgb(fdc[o + 1] as number);
    const b = dcToRgb(fdc[o + 2] as number);
    rgb[o] = r;
    rgb[o + 1] = g;
    rgb[o + 2] = b;
    const c = srgbToOklab(r, g, b);
    lab[o] = c[0];
    lab[o + 1] = c[1];
    lab[o + 2] = c[2];
  }
  return { rgb, lab };
}

/**
 * Write one sweep frame into `out` (display rgb, 3 floats per Gaussian). Only Gaussians
 * inside the dye band pay for a color conversion; the rest copy A or B.
 */
export function dyeSweepFrame(buf: SweepBuffers, u: number, out: Float32Array): void {
  const level = sweepLevel(u);
  const lo = level - SWEEP_BAND;
  const hi = level + SWEEP_BAND;
  const { rgbA, rgbB, labA, labB, height, edited } = buf;
  for (let i = 0; i < buf.count; i++) {
    const o = 3 * i;
    const h = height[i] as number;
    if (h >= hi) {
      out[o] = rgbA[o] as number;
      out[o + 1] = rgbA[o + 1] as number;
      out[o + 2] = rgbA[o + 2] as number;
    } else if (h <= lo) {
      out[o] = rgbB[o] as number;
      out[o + 1] = rgbB[o + 1] as number;
      out[o + 2] = rgbB[o + 2] as number;
    } else {
      const s = smoothstep(lo, hi, h);
      let L = (labB[o] as number) + ((labA[o] as number) - (labB[o] as number)) * s;
      const a = (labB[o + 1] as number) + ((labA[o + 1] as number) - (labB[o + 1] as number)) * s;
      const b = (labB[o + 2] as number) + ((labA[o + 2] as number) - (labB[o + 2] as number)) * s;
      if (edited[i]) L += SWEEP_EDGE_LIGHTNESS * (1 - Math.abs(2 * s - 1));
      const c = oklabToSrgbClamped(L, a, b);
      out[o] = c[0];
      out[o + 1] = c[1];
      out[o + 2] = c[2];
    }
  }
}
