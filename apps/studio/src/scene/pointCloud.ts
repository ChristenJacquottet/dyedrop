import type { Colorway } from '@dyedrop/schemas';

/** Colored points for the landing preview, with one baked paint layer per colorway. */
export interface PointCloud {
  count: number;
  /** Seven per point: center xyz, footprint radius, then the xyz offset used in point view. */
  points: Float32Array;
  /** sRGB bytes, three per point, in the same order as `colors`. */
  paints: Uint8ClampedArray[];
  colors: Colorway[];
}

export const POINT_STRIDE = 7;

export function createCloud(capacity: number, colors: Colorway[]): PointCloud {
  return {
    count: capacity,
    points: new Float32Array(capacity * POINT_STRIDE),
    paints: colors.map(() => new Uint8ClampedArray(capacity * 3)),
    colors,
  };
}

/** Write one point, with a deterministic offset that pulls the surface apart in point view. */
export function placePoint(
  points: Float32Array,
  index: number,
  x: number,
  y: number,
  z: number,
  radius: number,
  rand: () => number,
): void {
  const j = index * POINT_STRIDE;
  points[j] = x;
  points[j + 1] = y;
  points[j + 2] = z;
  points[j + 3] = radius;
  const amount = 0.025 + 0.17 * rand() ** 4;
  points[j + 4] = (rand() - 0.5) * amount;
  points[j + 5] = (rand() - 0.5) * amount;
  points[j + 6] = (rand() - 0.5) * amount;
}

/** Small deterministic generator, so every preview is identical on every load. */
export function randomSource(): () => number {
  let seed = 621;
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
}

export function rgbBytes(hex: string): [number, number, number] {
  const channel = (i: number) => Number.parseInt(hex.slice(i, i + 2), 16);
  return [channel(1), channel(3), channel(5)];
}
