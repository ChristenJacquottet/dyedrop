// OKLab conversions (Björn Ottosson's published constants) and gamut clipping.
// Normative reference: SPEC.md §11.1. The Python mirror lives in
// services/worker/dyedrop_worker/color/oklab.py and must stay in step.

export type Rgb = [number, number, number];
export type Oklab = [number, number, number];

export function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function linearToSrgb(c: number): number {
  return c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
}

export function linearToOklab(r: number, g: number, b: number): Oklab {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

export function oklabToLinear(L: number, a: number, b: number): Rgb {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

/** sRGB-encoded [0,1] → OKLab. */
export function srgbToOklab(r: number, g: number, b: number): Oklab {
  return linearToOklab(srgbToLinear(r), srgbToLinear(g), srgbToLinear(b));
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/** OKLab → sRGB-encoded, each channel clamped to [0,1] (no hue-preserving clip). */
export function oklabToSrgbClamped(L: number, a: number, b: number): Rgb {
  const [r, g, bl] = oklabToLinear(L, a, b);
  return [linearToSrgb(clamp01(r)), linearToSrgb(clamp01(g)), linearToSrgb(clamp01(bl))];
}

const GAMUT_EPS = 1e-6;
const GAMUT_STEPS = 12;

function inGamut(L: number, a: number, b: number): boolean {
  const [r, g, bl] = oklabToLinear(L, a, b);
  const lo = -GAMUT_EPS;
  const hi = 1 + GAMUT_EPS;
  return r >= lo && r <= hi && g >= lo && g <= hi && bl >= lo && bl <= hi;
}

/**
 * OKLab → sRGB-encoded, keeping lightness and hue and reducing chroma until the
 * color fits: bisect a chroma scale toward (L, 0, 0) in 12 steps (§11.4).
 */
export function oklabToSrgbGamutClipped(L: number, a: number, b: number): Rgb {
  if (inGamut(L, a, b)) return oklabToSrgbClamped(L, a, b);
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < GAMUT_STEPS; i++) {
    const mid = (lo + hi) / 2;
    if (inGamut(L, a * mid, b * mid)) lo = mid;
    else hi = mid;
  }
  return oklabToSrgbClamped(L, a * lo, b * lo);
}

export function hexToRgb(hex: string): Rgb {
  const m = /^#([0-9a-fA-F]{6})$/.exec(hex);
  if (!m) throw new Error(`Invalid hex color: ${hex}`);
  const n = Number.parseInt(m[1] as string, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export function rgbToHex(r: number, g: number, b: number): string {
  const to = (c: number) =>
    Math.round(clamp01(c) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${to(r)}${to(g)}${to(b)}`.toUpperCase();
}

export function hexToOklab(hex: string): Oklab {
  const [r, g, b] = hexToRgb(hex);
  return srgbToOklab(r, g, b);
}
