// The pocket radio: a procedural object, sampled in the browser. This is its only definition.
// The landing preview draws the cloud directly and Studio loads the same points as Gaussians.

import { hexToOklab, partReferenceColor, rgbToDc } from '@dyedrop/colorway';
import type { Colorway, ScenePart } from '@dyedrop/schemas';
import { computeBounds } from '../viewer/loaders.js';
import {
  createCloud,
  POINT_STRIDE,
  type PointCloud,
  placePoint,
  randomSource,
  rgbBytes,
} from './pointCloud.js';
import type { SplatScene } from './types.js';

type Vec3 = [number, number, number];
type Ink = Readonly<Vec3>;
type Axis = 0 | 1 | 2;

const AXES: readonly Axis[] = [0, 1, 2];
const TAU = Math.PI * 2;
const SHELL = 0;
const TRIM = 1;

/** The first color is the one the radio is built in. */
const PALETTE = [
  ['poppy', 'Poppy', '#FF5225'],
  ['butter', 'Butter', '#FFCA4E'],
  ['matcha', 'Matcha', '#86AB72'],
  ['lagoon', 'Lagoon', '#4098D6'],
  ['iris', 'Iris', '#A085E9'],
  ['carbon', 'Carbon', '#323437'],
] as const;

const clamp = (x: number) => Math.max(0, Math.min(1, x));

function radioColorways(): Colorway[] {
  return PALETTE.map(
    ([id, name, hex], i): Colorway => ({
      id,
      name,
      is_original: i === 0,
      is_concept: i > 0,
      spec: { version: 1, parts: i > 0 ? { shell: { hex } } : {} },
      swatch_hex: hex,
    }),
  );
}

interface RadioCloud extends PointCloud {
  /** SHELL or TRIM per point. */
  labels: Uint8Array;
}

let built: RadioCloud | null = null;

/** Sample the radio's surface once. The landing preview and Studio both read this cloud. */
export function buildRadio(): RadioCloud {
  if (built) return built;
  const rand = randomSource();
  const inks = PALETTE.map(([, , hex]) => rgbBytes(hex));
  const data = createCloud(265_000, radioColorways());
  const labels = new Uint8Array(data.count);
  const charcoal: Ink = [30, 31, 31];
  const ivory: Ink = [244, 239, 219];
  const metal: Ink = [183, 185, 181];
  const black: Ink = [10, 10, 11];
  let count = 0;
  /** A null ink marks the enclosure, which takes the colorway. Every other ink is a fitting. */
  function sample(x: number, y: number, z: number, r: number, ink: Ink | null, exposure = 1, spec = 0) {
    placePoint(data.points, count, x, y - 0.21, z, r, rand);
    labels[count] = ink ? TRIM : SHELL;
    const noise = 0.97 + rand() * 0.06;
    for (let c = 0; c < inks.length; c++) {
      const color = ink ?? (inks[c] as Ink);
      const dest = data.paints[c] as Uint8ClampedArray;
      for (let k = 0; k < 3; k++) dest[count * 3 + k] = (color[k] as number) * exposure * noise + spec;
    }
    count++;
  }

  // Sample the six faces of a rounded enclosure, with a baked softbox and
  // ambient occlusion at the joins between the shell and fittings.
  function box(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    bevel: number,
    ink: Ink | null,
    step = 0.014,
    shade = 1,
  ) {
    const half: Vec3 = [w / 2, h / 2, d / 2];
    const v: Vec3 = [0, 0, 0];
    const normal: Vec3 = [0, 0, 0];
    for (const axis of AXES)
      for (const side of [-1, 1]) {
        const a = ((axis + 1) % 3) as Axis;
        const c = ((axis + 2) % 3) as Axis;
        const nu = Math.ceil((2 * half[a]) / step);
        const nv = Math.ceil((2 * half[c]) / step);
        for (let u = 0; u <= nu; u++)
          for (let t = 0; t <= nv; t++) {
            v[axis] = side * half[axis];
            v[a] = half[a] * ((2 * (u + 0.24 * (rand() - 0.5))) / nu - 1);
            v[c] = half[c] * ((2 * (t + 0.24 * (rand() - 0.5))) / nv - 1);
            let len = 0;
            for (const k of AXES) {
              normal[k] = Math.sign(v[k]) * Math.max(0, Math.abs(v[k]) - half[k] + bevel);
              len += normal[k] ** 2;
            }
            len = Math.sqrt(len);
            for (const k of AXES) {
              v[k] += normal[k] * (bevel / len - 1);
              normal[k] /= len;
            }
            const [nx, ny, nz] = normal;
            const X = x + v[0];
            const Y = y + v[1];
            const Z = z + v[2];
            const shine = Math.max(0, -0.28 * nx + 0.46 * ny + 0.84 * nz) ** 28;
            let e = 0.67 + 0.3 * nz + 0.45 * ny - 0.19 * nx + 0.082 * Y - 0.034 * X;
            const spec = shine * 76 + Math.max(0, ny) * 15;
            if (w > 2.5 && nz > 0.9) {
              const shadow = (cx: number, cy: number, r: number) =>
                clamp(1 - (Math.hypot(X - cx, Y - cy) - r) * 6);
              e *=
                1 -
                0.56 * shadow(-0.49, -0.04, 0.591) -
                0.53 * shadow(0.78, 0.035, 0.265) -
                0.5 * shadow(0.53, -0.453, 0.118) -
                0.5 * shadow(1.03, -0.453, 0.118);
              e *=
                1 -
                0.43 *
                  clamp(
                    1 -
                      Math.hypot(
                        Math.max(0, Math.abs(X - 0.78) - 0.497),
                        Math.max(0, Math.abs(Y - 0.49) - 0.094),
                      ) *
                        11,
                  );
            }
            const seam = w > 2.5 && Math.abs(Z - 0.024) < 0.012;
            sample(X, Y, Z, step * 1.03, ink, Math.max(0.26, e) * shade * (seam ? 0.31 : 1), seam ? 0 : spec);
          }
      }
  }
  box(0, 0, 0, 2.86, 1.58, 0.876, 0.168, null);
  for (const s of [-1, 1]) {
    box(1.08 * s, -0.816, 0.015, 0.295, 0.092, 0.56, 0.04, charcoal, 0.012);
    box(1.116 * s, 0.806, -0.008, 0.215, 0.075, 0.237, 0.031, metal, 0.011);
    box(1.116 * s, 1.01, -0.008, 0.128, 0.398, 0.148, 0.052, charcoal, 0.011);
  }
  // Bent carry handle and the five piano keys.
  box(0, 1.24, -0.008, 2.358, 0.144, 0.167, 0.068, charcoal, 0.01);
  for (const s of [-1, 1])
    for (let i = 0; i < 20; i++) {
      const angle = ((i / 19) * Math.PI) / 2;
      for (let j = 0; j < 40; j++) {
        const k = (j / 40) * TAU;
        const radius = 0.13 + 0.064 * Math.cos(k);
        sample(
          s * (0.986 + radius * Math.cos(angle)),
          1.11 + radius * Math.sin(angle),
          -0.008 + 0.078 * Math.sin(k),
          0.011,
          charcoal,
          0.9 + 0.6 * Math.sin(angle) * Math.cos(k),
          5,
        );
      }
    }
  for (let i = 0; i < 5; i++)
    box(
      0.18 + i * 0.18,
      0.813 + (i === 1 ? -0.025 : 0),
      0.187,
      0.153,
      0.125,
      0.253,
      0.024,
      i === 0 ? charcoal : ivory,
      0.009,
    );

  function disk(
    x: number,
    y: number,
    z: number,
    r: number,
    d: number,
    ink: Ink,
    finish: 'matte' | 'chrome' | 'grille' = 'matte',
    step = 0.01,
  ) {
    const rings = Math.ceil(r / step);
    const layers = Math.ceil(d / step);
    for (let layer = -layers; layer <= rings; layer++) {
      const side = layer < 0;
      const radius = side ? r : r * (1 - layer / rings);
      const samples = Math.max(1, Math.ceil((TAU * radius) / step));
      for (let j = 0; j < samples; j++) {
        const a = ((j + rand() * 0.2) / samples) * TAU;
        const dx = radius * Math.cos(a);
        const dy = radius * Math.sin(a);
        const ridges = Math.sin(a * 72);
        let e = side ? 0.73 + 0.54 * Math.sin(a) - 0.12 * Math.cos(a) : 0.91 + (0.06 * dy) / r;
        let spec = 0;
        if (finish === 'chrome') {
          e = side ? 0.52 + 0.29 * Math.sin(a) + ridges * 0.125 : 0.93 + 0.15 * Math.cos(4 * a);
          spec = side ? 32 * (0.5 + 0.5 * ridges) : 25 * Math.cos(8 * a);
        }
        if (finish === 'grille') {
          e *= 0.77 + (0.4 * dy) / r;
          spec = 9 * (1 - radius / r);
        }
        if (layer === 0 || layer === 1) spec += 34 * clamp(0.45 + dy / r - (0.5 * dx) / r);
        sample(
          x + dx,
          y + dy,
          z + (side ? (layer / layers) * d : 0),
          step * 1.04,
          ink,
          Math.max(0.19, e),
          spec,
        );
      }
    }
  }
  disk(-0.51, 0, 0.48, 0.611, 0.05, charcoal);
  disk(-0.51, 0, 0.493, 0.588, 0.014, metal, 'chrome', 0.009);
  disk(-0.51, 0, 0.525, 0.572, 0.036, charcoal, 'grille', 0.008);
  // Perforated metal speaker with a fine highlight on the lower lip of each hole.
  for (let row = -16; row <= 16; row++)
    for (let col = -15; col <= 15; col++) {
      const x = (col + 0.5 * (row % 2)) * 0.038;
      const y = row * 0.033;
      if (x * x + y * y > 0.542 ** 2) continue;
      sample(x - 0.51, y - 0.005, 0.527, 0.014, metal, 0.28);
      sample(x - 0.51, y, 0.531, 0.012, black, 0.32);
    }
  disk(0.757, 0.035, 0.466, 0.273, 0.04, black);
  disk(0.757, 0.035, 0.482, 0.251, 0.019, metal, 'chrome');
  disk(0.757, 0.035, 0.615, 0.227, 0.136, metal, 'chrome', 0.007);
  disk(0.757, 0.035, 0.62, 0.205, 0.007, ivory, 'matte', 0.009);
  for (let i = 0; i < 33; i++) {
    const a = -0.68 + i * 0.141;
    const highlight = i % 4 === 0;
    for (let b = 0; b < (highlight ? 5 : 2); b++) {
      const radius = 0.303 + b * 0.008;
      sample(0.757 + radius * Math.cos(a), 0.035 + radius * Math.sin(a), 0.448, 0.006, charcoal);
    }
  }
  for (let i = 0; i < 12; i++) sample(0.757 - 0.005 * i, 0.035 + 0.015 * i, 0.628, 0.008, charcoal);
  for (const x of [0.51, 1.003]) {
    disk(x, -0.425, 0.47, 0.124, 0.039, black);
    disk(x, -0.425, 0.573, 0.103, 0.106, charcoal);
    disk(x, -0.425, 0.579, 0.09, 0.008, charcoal);
    for (let i = 0; i < 8; i++)
      sample(x + (x < 0.8 ? -0.005 : 0.005) * i, -0.425 + 0.009 * i, 0.588, 0.007, ivory);
  }
  box(0.757, 0.537, 0.459, 1.033, 0.196, 0.077, 0.032, black, 0.009);
  box(0.757, 0.537, 0.499, 0.979, 0.151, 0.013, 0.006, charcoal, 0.008);
  for (let i = 0; i < 51; i++) {
    const height = i % 5 === 0 ? 10 : 4;
    for (let j = 0; j < height; j++) sample(0.315 + i * 0.0177, 0.492 + j * 0.008, 0.512, 0.006, ivory);
  }
  box(0.664, 0.54, 0.517, 0.015, 0.136, 0.014, 0.005, null, 0.006);
  box(-0.2, -0.017, -0.448, 1.545, 0.74, 0.048, 0.024, null, 0.016, 0.81);
  for (let i = 0; i < 10; i++)
    box(0.859, 0.42 - i * 0.087, -0.452, 0.558, 0.032, 0.022, 0.01, charcoal, 0.014);
  built = { ...data, count, labels };
  return built;
}

/** The radio as a Studio scene: standing on y = 0, with everything but the enclosure locked. */
export function buildRadioScene(): SplatScene {
  const { count, points, paints, labels: cloudLabels } = buildRadio();
  const paint = paints[0] as Uint8ClampedArray;
  const labels = cloudLabels.slice(0, count);
  const positions = new Float32Array(count * 3);
  const scales = new Float32Array(count * 3);
  const fdc = new Float32Array(count * 3);
  let floor = Number.POSITIVE_INFINITY;
  for (let i = 0; i < count; i++) floor = Math.min(floor, points[i * POINT_STRIDE + 1] as number);
  let trimCount = 0;
  for (let i = 0; i < count; i++) {
    const j = i * POINT_STRIDE;
    const logScale = Math.log((points[j + 3] as number) * 0.64);
    for (let axis = 0; axis < 3; axis++) {
      positions[3 * i + axis] = (points[j + axis] as number) - (axis === 1 ? floor : 0);
      scales[3 * i + axis] = logScale;
      fdc[3 * i + axis] = rgbToDc((paint[3 * i + axis] as number) / 255);
    }
    trimCount += labels[i] as number;
  }
  const membership = new Uint8Array(count).fill(255);
  const parts: ScenePart[] = [
    {
      id: 'shell',
      label: SHELL,
      name: 'Enclosure',
      locked: false,
      source: 'auto',
      gaussian_count: count - trimCount,
      // Use the pigment itself. A median that includes the shadowed back would
      // push the lit front to white on every recolor.
      ref_oklab: hexToOklab(PALETTE[0][2]),
    },
    {
      id: 'trim',
      label: TRIM,
      name: 'Speaker and fittings',
      locked: true,
      source: 'auto',
      gaussian_count: trimCount,
      ref_oklab: partReferenceColor(fdc, null, labels, membership, TRIM),
    },
  ];
  return {
    id: 'radio',
    name: 'Pocket radio',
    count,
    positions,
    scales,
    fdc,
    labels,
    membership,
    // TRIM is 1, so the labels double as lock flags.
    locked: labels.slice(),
    ...computeBounds(positions, count),
    parts,
    colorways: radioColorways(),
    note: 'Procedural 3DGS Demo · generated in your browser · no CUDA or server required',
  };
}
