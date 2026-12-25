// The landing page's software renderer. It draws on a 2D canvas, so the first interaction
// works before any WebGL code downloads and in browsers without WebGL.

import { SH_C0 } from '@dyedrop/colorway';
import type { ScenePart } from '@dyedrop/schemas';
import type { DemoSlug } from '../links.js';
import {
  createCloud,
  POINT_STRIDE,
  type PointCloud,
  placePoint,
  randomSource,
  rgbBytes,
} from '../scene/pointCloud.js';
import type { SplatScene } from '../scene/types.js';
import { loadPrebakedDemo } from '../viewer/loaders.js';

/** Fetch a bundled demo through Studio's own loader and bake its colorways for the preview. */
export async function loadPreview(id: Exclude<DemoSlug, 'radio'>): Promise<PointCloud> {
  return previewFromScene(await loadPrebakedDemo(id), id === 'bottle' ? 1.4 : 1.45);
}

/** Splats become round points, shaded from their baked lighting. Studio draws the full anisotropic splats. */
export function previewFromScene(scene: SplatScene, zoom: number): PointCloud {
  const { count, positions, fdc, labels } = scene;
  const scales = scene.scales as Float32Array;
  const data = createCloud(count, scene.colorways);
  const rand = randomSource();
  const original = data.paints[0] as Uint8ClampedArray;
  const partByLabel = new Map<number, ScenePart>(scene.parts.map((part) => [part.label, part]));
  const inks = scene.colorways.map(
    (colorway) =>
      new Map(
        scene.parts.map((part) => {
          const edit = colorway.spec.parts[part.id];
          return [part.label, edit && !part.locked ? rgbBytes(edit.hex) : null];
        }),
      ),
  );

  // Estimate each point's illumination relative to the rest of its material.
  const light = new Float32Array(count);
  const total = new Map<number, number>();
  for (let i = 0; i < count; i++) {
    const k = i * 3;
    placePoint(
      data.points,
      i,
      (positions[k] as number) * zoom,
      ((positions[k + 1] as number) - scene.center[1]) * zoom,
      (positions[k + 2] as number) * zoom,
      Math.exp(scales[k] as number) * 2.04 * zoom,
      rand,
    );
    const channel = (axis: number) => Math.max(0, 255 * (0.5 + SH_C0 * (fdc[k + axis] as number)));
    const r = channel(0);
    const g = channel(1);
    const b = channel(2);
    original.set([r, g, b], k);
    light[i] = Math.sqrt(0.24 * r * r + 0.65 * g * g + 0.11 * b * b);
    const label = labels[i] as number;
    total.set(label, (total.get(label) ?? 0) + (light[i] as number));
  }
  for (let i = 0; i < count; i++) {
    const label = labels[i] as number;
    const members = partByLabel.get(label)?.gaussian_count ?? 0;
    const intensity = Math.min(2.3, ((light[i] as number) * members) / Math.max(1, total.get(label) ?? 0));
    for (let c = 1; c < inks.length; c++) {
      const ink = inks[c]?.get(label);
      const paint = data.paints[c] as Uint8ClampedArray;
      for (let axis = 0; axis < 3; axis++) {
        const k = i * 3 + axis;
        const tint = ink?.[axis];
        paint[k] =
          tint === undefined
            ? (original[k] as number)
            : tint * (0.14 + 0.79 * Math.min(1, intensity)) + Math.max(0, intensity - 1) * (60 + tint * 0.2);
      }
    }
  }
  return data;
}

export type DrawPreview = (
  data: PointCloud,
  yaw: number,
  pitch: number,
  color: number,
  explode?: number,
  draft?: boolean,
) => void;

/**
 * Resolve point footprints in software. A shallow depth penalty toward the edge of each
 * footprint lets neighboring points share a surface.
 */
export function createPainter(canvas: HTMLCanvasElement): DrawPreview {
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  let pixels: ImageData | null = null;
  let depth = new Float32Array(0);
  const edge = Math.exp(-1.9);
  const falloff = Uint8ClampedArray.from(
    { length: 256 },
    (_, i) => (255 * (Math.exp((-1.9 * i) / 255) - edge)) / (Math.exp(-1.9 * 0.65) - edge),
  );
  return (data, yaw, pitch, color, explode = 0, draft = false) => {
    const w = canvas.width;
    const h = canvas.height;
    if (!pixels || pixels.width !== w || pixels.height !== h) {
      pixels = ctx.createImageData(w, h);
      depth = new Float32Array(w * h);
    }
    const out = pixels.data;
    out.fill(0);
    depth.fill(-10);
    const cs = Math.cos(yaw);
    const sn = Math.sin(yaw);
    const cp = Math.cos(pitch);
    const sp = Math.sin(pitch);
    const scale = Math.min(w / 3.48, h / 2.88);
    const points = data.points;
    const paint = data.paints[color] as Uint8ClampedArray;
    const stride = draft && data.count > 90_000 ? 3 : 1;
    for (let i = 0; i < data.count; i += stride) {
      if (explode > 0.98 && i % 3) continue;
      const j = i * POINT_STRIDE;
      const x = (points[j] as number) + (points[j + 4] as number) * explode;
      const y = (points[j + 1] as number) + (points[j + 5] as number) * explode;
      const z = (points[j + 2] as number) + (points[j + 6] as number) * explode;
      const d = cs * z - sn * x;
      const distance = cp * d + sp * y;
      const s = (scale * 8) / (8 - distance);
      const u = w * 0.5 + s * (cs * x + sn * z);
      const v = h * 0.5 - s * (cp * y - sp * d);
      const r = Math.max(
        0.83,
        (points[j + 3] as number) * s * (stride === 3 ? 2.08 : 1) * (1 - 0.72 * explode),
      );
      const x1 = Math.max(0, Math.ceil(u - r));
      const x2 = Math.min(w - 1, Math.floor(u + r));
      const y1 = Math.max(0, Math.ceil(v - r));
      const y2 = Math.min(h - 1, Math.floor(v + r));
      const inv = 1 / (r * r);
      for (let ty = y1; ty <= y2; ty++) {
        const dy2 = (ty - v) * (ty - v);
        for (let tx = x1, k = ty * w + x1; tx <= x2; tx++, k++) {
          const rho = ((tx - u) * (tx - u) + dy2) * inv;
          if (rho >= 1) continue;
          const score = distance - 0.013 * rho;
          if ((depth[k] as number) > score) continue;
          depth[k] = score;
          const q = k * 4;
          out[q] = paint[i * 3] as number;
          out[q + 1] = paint[i * 3 + 1] as number;
          out[q + 2] = paint[i * 3 + 2] as number;
          out[q + 3] = Math.max(out[q + 3] as number, falloff[(rho * 255) | 0] as number);
        }
      }
    }
    ctx.putImageData(pixels, 0, 0);
  };
}
