// Turning a colorway spec (SPEC.md §11.2) into per-part edits, plus the backdrop rule (§5.5).

import type { ColorwaySpec, ScenePart } from '@dyedrop/schemas';
import { hexToOklab, type Oklab, oklabToSrgbGamutClipped, rgbToHex } from './oklab.js';
import type { PartEdit } from './okshift.js';

export class ColorwayError extends Error {}

/** Validate a colorway against a product's parts and resolve it to engine edits. */
export function resolveEdits(parts: readonly ScenePart[], spec: ColorwaySpec): PartEdit[] {
  const byId = new Map(parts.map((p) => [p.id, p]));
  const edits: PartEdit[] = [];
  for (const [partId, edit] of Object.entries(spec.parts)) {
    const part = byId.get(partId);
    if (!part) throw new ColorwayError(`Colorway names a part that doesn't exist: ${partId}`);
    if (part.locked) throw new ColorwayError(`"${part.name}" is locked and can't be recolored.`);
    edits.push({
      label: part.label,
      ref: part.ref_oklab as Oklab,
      target: hexToOklab(edit.hex),
      lightness: edit.lightness ?? 'match',
    });
  }
  return edits;
}

/** Chip color of a colorway: the color of its largest edited part, or `fallback`. */
export function swatchHex(parts: readonly ScenePart[], spec: ColorwaySpec, fallback: string): string {
  let best: { count: number; hex: string } | null = null;
  for (const part of parts) {
    const edit = spec.parts[part.id];
    if (edit && (!best || part.gaussian_count > best.count)) {
      best = { count: part.gaussian_count, hex: edit.hex };
    }
  }
  return best ? best.hex : fallback;
}

/**
 * Cyclorama backdrop for a colorway: keep the hue of `hex`, fix lightness and chroma.
 * Near-neutral colors give a neutral backdrop.
 */
export function backdropHex(hex: string, mode: 'light' | 'dark'): string {
  const [, a, b] = hexToOklab(hex);
  const chroma = Math.hypot(a, b);
  const L = mode === 'light' ? 0.93 : 0.24;
  const C = chroma < 0.01 ? 0 : 0.02;
  const k = chroma > 0 ? C / chroma : 0;
  const [r, g, bl] = oklabToSrgbGamutClipped(L, a * k, b * k);
  return rgbToHex(r, g, bl);
}
