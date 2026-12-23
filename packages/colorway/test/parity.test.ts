// Parity with the Python engine (SPEC.md §11.6). The fixture is written by
// `just parity-fixture` (services/worker) and holds explicit inputs and expected outputs.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  displayColors,
  dyeSweepColor,
  dyeSweepFrame,
  type Oklab,
  partReferenceColor,
  recolorGaussian,
  recolorSplatDc,
  rgbToDc,
  srgbToOklab,
} from '../src/index.js';

const fixture = JSON.parse(
  readFileSync(new URL('../../schemas/fixtures/okshift-parity.v1.json', import.meta.url), 'utf8'),
);
const TOL: number = fixture.tolerance;

function maxDiff(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let d = 0;
  for (let i = 0; i < b.length; i++) d = Math.max(d, Math.abs((a[i] as number) - (b[i] as number)));
  return d;
}

describe('parity with the Python engine', () => {
  it('covers the specified vector counts and both lightness modes', () => {
    expect(fixture.recolor.rows.length).toBeGreaterThanOrEqual(10_000);
    expect(fixture.sweep.rows.length).toBeGreaterThanOrEqual(10_000);
    expect(new Set(fixture.recolor.rows.map((row: number[]) => row[13])).size).toBe(2);
  });
  it('converts sRGB to OKLab', () => {
    let worst = 0;
    for (const row of fixture.oklab.rows as number[][]) {
      const lab = srgbToOklab(row[0] as number, row[1] as number, row[2] as number);
      worst = Math.max(worst, maxDiff(lab, row.slice(3, 6)));
    }
    expect(worst).toBeLessThan(TOL);
    console.info('parity oklab', { vectors: fixture.oklab.rows.length, maxAbsError: worst, tolerance: TOL });
  });

  it('recolors Gaussians', () => {
    let worst = 0;
    for (const r of fixture.recolor.rows as number[][]) {
      const out = recolorGaussian(
        r.slice(0, 3),
        r.slice(3, 6),
        {
          ref: r.slice(6, 9) as Oklab,
          target: r.slice(9, 12) as Oklab,
          lightness: r[13] === 1 ? 'match' : 'keep',
        },
        r[12] as number,
      );
      worst = Math.max(worst, maxDiff(out.fdc, r.slice(14, 17)), maxDiff(out.rest, r.slice(17, 20)));
    }
    expect(worst).toBeLessThan(TOL);
    console.info('parity recolor', {
      vectors: fixture.recolor.rows.length,
      maxAbsError: worst,
      tolerance: TOL,
    });
  });

  it('computes dye sweep colors', () => {
    let worst = 0;
    for (const r of fixture.sweep.rows as number[][]) {
      const rgb = dyeSweepColor(
        r.slice(0, 3) as Oklab,
        r.slice(3, 6) as Oklab,
        r[6] as number,
        r[8] === 1,
        r[7] as number,
      );
      worst = Math.max(worst, maxDiff(rgb, r.slice(9, 12)));
    }
    expect(worst).toBeLessThan(TOL);
    console.info('parity sweep', { vectors: fixture.sweep.rows.length, maxAbsError: worst, tolerance: TOL });
  });

  it('computes part reference colors', () => {
    for (const c of fixture.reference.cases) {
      const n = c.opacity.length;
      const ref = partReferenceColor(c.fdc, c.opacity, new Uint8Array(n).fill(1), c.membership, 1);
      expect(maxDiff(ref, c.out)).toBeLessThan(TOL);
    }
  });
});

describe('batch paths agree with the scalar reference', () => {
  const rows = fixture.recolor.rows as number[][];
  const n = 256;

  it('recolorSplatDc matches recolorGaussian', () => {
    const fdc = new Float32Array(3 * n);
    const labels = new Uint8Array(n);
    const membership = new Uint8Array(n);
    const first = rows[0] as number[];
    const edit = {
      label: 1,
      ref: first.slice(6, 9) as Oklab,
      target: first.slice(9, 12) as Oklab,
      lightness: 'match' as const,
    };
    for (let i = 0; i < n; i++) {
      fdc.set((rows[i] as number[]).slice(0, 3), 3 * i);
      labels[i] = i % 3 === 0 ? 0 : 1;
      membership[i] = (i * 7) % 256;
    }
    const out = recolorSplatDc(fdc, labels, membership, [edit]);
    for (let i = 0; i < n; i++) {
      const dc = fdc.subarray(3 * i, 3 * i + 3);
      const want = labels[i] === 1 ? recolorGaussian(dc, [], edit, (membership[i] as number) / 255).fdc : dc;
      expect(maxDiff(out.subarray(3 * i, 3 * i + 3), want)).toBeLessThan(1e-5);
    }
  });

  it('dyeSweepFrame matches dyeSweepColor', () => {
    const a = new Float32Array(3 * n);
    const b = new Float32Array(3 * n);
    const height = new Float32Array(n);
    const edited = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const r = rows[i] as number[];
      a.set(r.slice(0, 3), 3 * i);
      b.set(r.slice(14, 17), 3 * i);
      height[i] = i / (n - 1);
      edited[i] = i % 2;
    }
    const A = displayColors(a);
    const B = displayColors(b);
    const buf = { count: n, rgbA: A.rgb, rgbB: B.rgb, labA: A.lab, labB: B.lab, height, edited };
    const out = new Float32Array(3 * n);
    for (const u of [0, 0.25, 0.5, 0.9, 1]) {
      dyeSweepFrame(buf, u, out);
      for (let i = 0; i < n; i++) {
        const want = dyeSweepColor(
          Array.from(A.lab.subarray(3 * i, 3 * i + 3)) as Oklab,
          Array.from(B.lab.subarray(3 * i, 3 * i + 3)) as Oklab,
          height[i] as number,
          edited[i] === 1,
          u,
        );
        expect(maxDiff(out.subarray(3 * i, 3 * i + 3), want)).toBeLessThan(1e-4);
      }
    }
  });
});

describe('engine invariants', () => {
  it('leaves a Gaussian untouched at membership 0', () => {
    const p = { ref: [0.5, 0.1, 0] as Oklab, target: [0.7, -0.1, 0.1] as Oklab, lightness: 'match' as const };
    const out = recolorGaussian([0.3, -0.2, 1.1], [0.1, 0.2, 0.3], p, 0);
    expect(out.fdc).toEqual([0.3, -0.2, 1.1]);
    expect(out.rest).toEqual([0.1, 0.2, 0.3]);
  });

  it('lands a flat part on its target color', () => {
    const target = srgbToOklab(0.11, 0.306, 0.502);
    const ref = srgbToOklab(0.8, 0.2, 0.2);
    const dc = [rgbToDc(0.8), rgbToDc(0.2), rgbToDc(0.2)];
    const out = recolorGaussian(dc, [], { ref, target, lightness: 'match' }, 1);
    expect(maxDiff(out.fdc, [rgbToDc(0.11), rgbToDc(0.306), rgbToDc(0.502)])).toBeLessThan(1e-3);
  });

  it('starts a sweep on A and ends on B', () => {
    const A: Oklab = [0.6, 0.1, 0.05];
    const B: Oklab = [0.4, -0.1, 0.02];
    for (const h of [0, 0.5, 1]) {
      expect(maxDiff(dyeSweepColor(A, B, h, true, 0), dyeSweepColor(A, A, h, false, 0))).toBeLessThan(1e-9);
      expect(maxDiff(dyeSweepColor(A, B, h, true, 1), dyeSweepColor(B, B, h, false, 1))).toBeLessThan(1e-9);
    }
  });
});
