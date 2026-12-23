// A procedural sneaker, so the studio works with no capture, no GPU and no download.
// It is built the way a captured product arrives: colored points with baked shading,
// part labels and soft memberships. It is a stand-in, not a reconstruction.

import { hexToRgb, partReferenceColor, rgbToDc } from '@dyedrop/colorway';
import type { Colorway, ScenePart } from '@dyedrop/schemas';
import type { SplatScene } from './types.js';

const PARTS = [
  { id: 'upper', label: 1, name: 'Upper', hex: '#C8452E', locked: false },
  { id: 'midsole', label: 2, name: 'Midsole', hex: '#ECE9E2', locked: false },
  { id: 'outsole', label: 3, name: 'Outsole', hex: '#7A5536', locked: false },
  { id: 'laces', label: 4, name: 'Laces', hex: '#F1EEE6', locked: false },
  { id: 'tongue', label: 5, name: 'Tongue', hex: '#B03A26', locked: false },
  { id: 'lining', label: 6, name: 'Lining', hex: '#3B3B3F', locked: false },
  { id: 'logo', label: 7, name: 'Logo', hex: '#F6F5F1', locked: true },
  { id: 'heel-tab', label: 8, name: 'Heel tab', hex: '#232326', locked: false },
] as const;

const COLORWAYS: Colorway[] = [
  colorway('original', 'Original', {}, false),
  colorway('ocean', 'Ocean', {
    upper: '#1C4E80',
    tongue: '#163E66',
    outsole: '#1D2A38',
    'heel-tab': '#F2F2F0',
  }),
  colorway('volt', 'Volt', {
    upper: '#C6F135',
    tongue: '#A9D31F',
    midsole: '#FFFFFF',
    outsole: '#2B2B2B',
    laces: '#161616',
  }),
  colorway('moss', 'Moss', {
    upper: '#5E7A4E',
    tongue: '#4C6640',
    midsole: '#E8E0CC',
    outsole: '#8A5A2B',
  }),
  colorway('orchid', 'Orchid', {
    upper: '#8E5BD0',
    tongue: '#7646B8',
    outsole: '#F2B8D8',
    laces: '#F7F1FF',
    'heel-tab': '#F2B8D8',
  }),
  colorway('chalk', 'Chalk', {
    upper: '#E9E6DF',
    tongue: '#DAD6CC',
    outsole: '#CFC9BC',
    'heel-tab': '#B9B2A3',
    lining: '#8D8A84',
  }),
];

function colorway(id: string, name: string, parts: Record<string, string>, concept = true): Colorway {
  const first = Object.values(parts)[0];
  return {
    id,
    name,
    is_original: id === 'original',
    is_concept: concept,
    spec: {
      version: 1,
      parts: Object.fromEntries(Object.entries(parts).map(([part, hex]) => [part, { hex }])),
    },
    swatch_hex: first ?? PARTS[0].hex,
  };
}

/** Small deterministic generator, so the demo product is identical on every load. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Half-width of the footprint at t (0 = heel, 1 = toe). */
function halfWidth(t: number): number {
  const along = 0.25 + 0.1 * smooth(0.3, 0.7, t) - 0.035 * Math.exp(-(((t - 0.36) / 0.13) ** 2));
  const cap = (1 - Math.abs(2 * t - 1) ** 4) ** 0.45;
  return along * cap;
}

/** Top of the sole. */
const soleTop = (t: number) => 0.2 - 0.06 * smooth(0.15, 0.85, t);
/** Bottom of the sole: flat, with a little toe spring. */
const soleBottom = (t: number) => 0.07 * smooth(0.72, 1, t) ** 2;

const RIDGE: [number, number][] = [
  [0, 0.7],
  [0.05, 0.82],
  [0.22, 0.72],
  [0.4, 0.78],
  [0.62, 0.52],
  [0.82, 0.36],
  [1, 0.27],
];

/** Height of the upper's ridge line. */
function ridge(t: number): number {
  for (let i = 1; i < RIDGE.length; i++) {
    const [t1, h1] = RIDGE[i] as [number, number];
    if (t <= t1) {
      const [t0, h0] = RIDGE[i - 1] as [number, number];
      return h0 + (h1 - h0) * smooth(t0, t1, t);
    }
  }
  return 0.27;
}

/** The foot opening, as a fraction of the half-width that is cut away at t. */
function opening(t: number): number {
  return 0.72 * smooth(0.07, 0.14, t) * (1 - smooth(0.34, 0.43, t));
}

/** A teardrop mark in local coordinates u, v ∈ [−1, 1]: round below, pointed above. */
function insideDrop(u: number, v: number): boolean {
  if (v < -0.2) return u * u + (v + 0.2) ** 2 < 0.62 * 0.62;
  const width = 0.62 * (1 - (v + 0.2) / 1.2) ** 0.8;
  return v < 1 && Math.abs(u) < width;
}

interface Builder {
  positions: number[];
  rgb: number[];
  labels: number[];
  membership: number[];
}

const LIGHT = normalize([-0.35, 0.82, 0.45]);

function normalize(v: [number, number, number]): [number, number, number] {
  const n = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / n, v[1] / n, v[2] / n];
}

export function buildDemoProduct(pointBudget = 190_000): SplatScene {
  const random = mulberry32(7);
  const b: Builder = { positions: [], rgb: [], labels: [], membership: [] };
  const base = PARTS.map((p) => hexToRgb(p.hex));
  const index = (id: (typeof PARTS)[number]['id']) => PARTS.findIndex((p) => p.id === id);

  function add(
    part: number,
    x: number,
    y: number,
    z: number,
    normal: [number, number, number],
    occlusion: number,
    texture: number,
    membership = 255,
  ) {
    const n = normalize(normal);
    const lambert = Math.max(0, n[0] * LIGHT[0] + n[1] * LIGHT[1] + n[2] * LIGHT[2]);
    const shade = (0.42 + 0.62 * lambert) * occlusion * (1 + texture) * (0.97 + 0.06 * random());
    const color = base[part] as [number, number, number];
    const jitter = 0.004 * (random() - 0.5);
    b.positions.push(x + n[0] * jitter, y + n[1] * jitter, z + n[2] * jitter);
    // Baked shading multiplies in display space, with a faint warm/cool drift like a real capture.
    const drift = 0.015 * (random() - 0.5);
    b.rgb.push(
      Math.min(1, color[0] * shade + drift),
      Math.min(1, color[1] * shade),
      Math.min(1, color[2] * shade - drift),
    );
    b.labels.push((PARTS[part] as (typeof PARTS)[number]).label);
    b.membership.push(membership);
  }

  /** Sample t with density proportional to the footprint width, so points spread evenly. */
  const sampleT = () => {
    for (;;) {
      const t = random();
      if (random() * 0.36 < halfWidth(t) + 0.03) return t;
    }
  };
  const widthSlope = (t: number) => (halfWidth(t + 0.004) - halfWidth(t - 0.004)) / 0.008;

  // Sole wall: outsole below, midsole above.
  const soleCount = Math.round(pointBudget * 0.24);
  for (let i = 0; i < soleCount; i++) {
    const t = sampleT();
    const side = random() < 0.5 ? -1 : 1;
    const bottom = soleBottom(t);
    const top = soleTop(t);
    const y = bottom + (top - bottom) * random();
    const split = bottom + (top - bottom) * 0.36;
    const flare = 1.05 + 0.03 * (1 - (y - bottom) / (top - bottom));
    const part = y < split ? index('outsole') : index('midsole');
    const groove = part === index('outsole') ? -0.1 * (Math.sin(t * 150) > 0.4 ? 1 : 0) : 0;
    const seam = Math.abs(y - split) < 0.006 ? 150 + Math.round(random() * 100) : 255;
    const occlusion = 0.72 + 0.28 * smooth(bottom, bottom + 0.06, y);
    add(
      part,
      2 * t - 1,
      y,
      side * halfWidth(t) * flare,
      [-widthSlope(t) * 0.5, 0.05, side],
      occlusion,
      groove,
      seam,
    );
  }

  // Upper shell, with the tongue, laces, logo and heel tab as regions of it.
  const upperCount = Math.round(pointBudget * 0.62);
  for (let i = 0; i < upperCount; i++) {
    const t = sampleT();
    const phi = Math.PI * random();
    const w = halfWidth(t);
    const top = soleTop(t);
    const lift = Math.sin(phi) ** 0.75;
    const z = w * Math.cos(phi);
    const y = top + (ridge(t) - top) * lift;
    const across = Math.abs(Math.cos(phi));
    if (across < opening(t)) continue;

    const slope = (ridge(t + 0.01) - ridge(t - 0.01)) / 0.04;
    const normal: [number, number, number] = [-slope * lift, Math.sin(phi), Math.cos(phi)];
    const weave = 0.05 * Math.sin(t * 260) * Math.sin(phi * 90);
    const occlusion = 0.8 + 0.2 * smooth(0, 0.25, lift);

    let part: number = index('upper');
    let texture = weave;
    let raise = 0;
    let membership = 255;
    const rim = across - opening(t);
    if (t < 0.075 && lift > 0.55) {
      part = index('heel-tab');
      texture = 0;
    } else if (t > 0.4 && t < 0.74 && across < 0.3) {
      const lace = Math.abs(((t - 0.43) / 0.05) % 1) - 0.5;
      if (t > 0.43 && t < 0.71 && Math.abs(lace) > 0.32 && across < 0.26) {
        part = index('laces');
        texture = 0.04 * Math.sin(phi * 400);
        raise = 0.012;
        membership = Math.abs(lace) < 0.36 ? 170 : 255;
      } else {
        part = index('tongue');
        raise = -0.006;
      }
    } else if (opening(t) > 0 && rim < 0.05) {
      part = index('lining');
      texture = 0;
      membership = rim > 0.04 ? 180 : 255;
    } else {
      const u = (t - 0.3) / 0.075;
      const v = (lift - 0.36) / 0.3;
      if (Math.abs(u) < 1 && Math.abs(v) < 1 && insideDrop(u, v)) {
        part = index('logo');
        texture = 0;
        raise = 0.004;
      }
    }
    const n = normalize(normal);
    add(
      part,
      2 * t - 1 + n[0] * raise,
      y + n[1] * raise,
      z + n[2] * raise,
      normal,
      occlusion,
      texture,
      membership,
    );
  }

  // Inside the shoe, visible through the opening: insole and inner wall.
  const liningCount = Math.round(pointBudget * 0.14);
  for (let i = 0; i < liningCount; i++) {
    const t = 0.06 + 0.4 * random();
    const w = halfWidth(t) * 0.93;
    if (random() < 0.4) {
      const z = w * (2 * random() - 1);
      add(index('lining'), 2 * t - 1, soleTop(t) + 0.015, z, [0, 1, 0], 0.5, 0);
    } else {
      const phi = Math.PI * random();
      const lift = Math.sin(phi) ** 0.75 * 0.96;
      const top = soleTop(t);
      const depth = 0.45 + 0.4 * lift;
      add(
        index('lining'),
        2 * t - 1,
        top + (ridge(t) - top) * lift,
        w * Math.cos(phi),
        [0, -0.3, -Math.cos(phi)],
        depth,
        0,
      );
    }
  }

  return finish(b);
}

function finish(b: Builder): SplatScene {
  const count = b.labels.length;
  const positions = new Float32Array(b.positions);
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < count; i++) {
    const y = positions[3 * i + 1] as number;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const height = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    positions[3 * i + 1] = (positions[3 * i + 1] as number) - minY;
    height[i] = (positions[3 * i + 1] as number) / (maxY - minY);
  }
  const fdc = Float32Array.from(b.rgb, rgbToDc);
  const labels = Uint8Array.from(b.labels);
  const membership = Uint8Array.from(b.membership);

  const counts = new Map<number, number>();
  for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1);
  const parts: ScenePart[] = PARTS.map((p) => ({
    id: p.id,
    label: p.label,
    name: p.name,
    locked: p.locked,
    source: 'auto',
    ref_oklab: partReferenceColor(fdc, null, labels, membership, p.label),
    gaussian_count: counts.get(p.label) ?? 0,
  }));

  return {
    name: 'Trail Runner',
    count,
    positions,
    fdc,
    labels,
    membership,
    height,
    radius: 1.08,
    center: [0, (maxY - minY) / 2, 0],
    parts,
    colorways: COLORWAYS,
    note: 'Demo product, generated in your browser. Filming your own arrives with the capture pipeline.',
  };
}
