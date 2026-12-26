import type { DemoSlug } from '../links.js';

export interface LandingObject {
  id: DemoSlug;
  name: string;
  /** Resting view angles, in radians. */
  yaw: number;
  pitch: number;
  /** Index of the colorway shown first. */
  tint: number;
}

export const OBJECTS: readonly LandingObject[] = [
  { id: 'radio', name: 'Pocket radio', yaw: -0.54, pitch: 0.23, tint: 0 },
  { id: 'sneaker', name: 'Trail Runner', yaw: -0.42, pitch: 0.29, tint: 4 },
  { id: 'bottle', name: 'Studio Matte Bottle', yaw: -0.24, pitch: 0.17, tint: 2 },
];

export interface Selection {
  object: number;
  /** One colorway index per object. */
  colors: number[];
}

export const DEFAULT_SELECTION: Selection = { object: 0, colors: OBJECTS.map((item) => item.tint) };

const COLORWAYS_PER_OBJECT = 6;
const isIndex = (value: unknown, length: number) =>
  Number.isInteger(value) && (value as number) >= 0 && (value as number) < length;

/** Restore the choice kept in this history entry, so Back returns to the object and color you left. */
export function readSelection(state: unknown): Selection {
  const saved = (state as { objectStudio?: Partial<Selection> } | null)?.objectStudio;
  if (
    !saved ||
    !isIndex(saved.object, OBJECTS.length) ||
    !Array.isArray(saved.colors) ||
    saved.colors.length !== OBJECTS.length ||
    !saved.colors.every((color) => isIndex(color, COLORWAYS_PER_OBJECT))
  ) {
    return DEFAULT_SELECTION;
  }
  return saved as Selection;
}
