import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SELECTION, OBJECTS, readSelection } from '../src/landing/objects.js';
import { loadPreview } from '../src/landing/preview.js';
import { DEMO_PRODUCTS, IMPORT_HREF, opensStudio, readStudioQuery, studioHref } from '../src/links.js';
import { buildRadio, buildRadioScene } from '../src/scene/radio.js';

const DEMOS_ROOT = resolve(import.meta.dirname, '../public/demos');

/** Serve ./demos/... from the bundled files, as the static site does. */
function serveDemos() {
  vi.stubGlobal('fetch', async (url: string) => {
    expect(url.startsWith('./demos/')).toBe(true);
    return new Response(readFileSync(resolve(DEMOS_ROOT, url.slice('./demos/'.length))));
  });
}

afterEach(() => vi.unstubAllGlobals());

describe('Landing and Studio links', () => {
  it('opens the landing page only without a Studio query', () => {
    for (const search of ['', '?', '?utm_source=x', '?ref=drop']) expect(opensStudio(search)).toBe(false);
    for (const search of [
      '?product=bottle',
      '?drop=sneaker&c=cobalt',
      '?c=volt',
      '?colorway=moss',
      '?lite=1',
    ])
      expect(opensStudio(search)).toBe(true);
    expect(opensStudio(IMPORT_HREF)).toBe(true);
  });

  it('keeps the meaning of links published before the landing page', () => {
    expect(readStudioQuery('?drop=sneaker&c=cobalt')).toMatchObject({
      dropMode: true,
      demoSlug: 'sneaker',
      colorwayId: 'cobalt',
    });
    expect(readStudioQuery('?product=bottle&colorway=matcha&lite=1')).toMatchObject({
      dropMode: false,
      demoSlug: 'bottle',
      colorwayId: 'matcha',
      forceLite: true,
    });
    expect(readStudioQuery('?c=volt')).toMatchObject({ demoSlug: 'sneaker', colorwayId: 'volt' });
    expect(readStudioQuery('?product=unknown').demoSlug).toBe('sneaker');
  });

  it('asks for a local file in Studio but never over a shared Drop', () => {
    expect(readStudioQuery(IMPORT_HREF).askFile).toBe(true);
    expect(readStudioQuery('?drop=bottle&import=1').askFile).toBe(false);
  });

  it('carries every landing object and color into Studio', async () => {
    serveDemos();
    expect(OBJECTS.map((item) => item.id)).toEqual(DEMO_PRODUCTS.map((product) => product.id));
    for (const { id, tint } of OBJECTS) {
      const preview = id === 'radio' ? buildRadio() : await loadPreview(id);
      expect(preview.colors[tint]).toBeDefined();
      expect(preview.paints).toHaveLength(preview.colors.length);
      for (const color of preview.colors) {
        expect(readStudioQuery(studioHref(id, color.id))).toMatchObject({
          demoSlug: id,
          colorwayId: color.id,
        });
      }
    }
  });
});

describe('Restored landing selection', () => {
  it('returns the saved choice and ignores damaged history state', () => {
    const saved = { object: 2, colors: [1, 0, 5] };
    expect(readSelection({ objectStudio: saved })).toEqual(saved);
    for (const state of [
      null,
      'x',
      {},
      { objectStudio: { object: 3, colors: [0, 0, 0] } },
      { objectStudio: { object: 0, colors: [0, 0] } },
      { objectStudio: { object: 0, colors: [0, 0, 6] } },
    ])
      expect(readSelection(state)).toEqual(DEFAULT_SELECTION);
  });
});

describe('Pocket radio', () => {
  it('gives Studio the landing page geometry, standing on the ground', () => {
    const cloud = buildRadio();
    const scene = buildRadioScene();
    expect(scene.count).toBe(cloud.count);
    expect(scene.colorways).toEqual(cloud.colors);
    let low = Number.POSITIVE_INFINITY;
    for (let i = 0; i < scene.count; i++) low = Math.min(low, scene.positions[3 * i + 1] as number);
    expect(low).toBe(0);
    const lift = (scene.positions[1] as number) - (cloud.points[1] as number);
    const last = scene.count - 1;
    expect((scene.positions[3 * last + 1] as number) - (cloud.points[7 * last + 1] as number)).toBeCloseTo(
      lift,
      5,
    );
  });

  it('recolors the enclosure and locks every fitting', () => {
    const { paints } = buildRadio();
    const scene = buildRadioScene();
    const [shell, trim] = scene.parts;
    expect(shell).toMatchObject({ id: 'shell', locked: false });
    expect(trim).toMatchObject({ id: 'trim', locked: true });
    expect((shell?.gaussian_count ?? 0) + (trim?.gaussian_count ?? 0)).toBe(scene.count);
    let mislabeled = 0;
    for (let i = 0; i < scene.count; i++) {
      const [first, second] = paints as [Uint8ClampedArray, Uint8ClampedArray];
      const recolored = first[3 * i + 1] !== second[3 * i + 1];
      if (recolored !== (scene.labels[i] === shell?.label)) mislabeled++;
    }
    expect(mislabeled).toBe(0);
    for (const colorway of scene.colorways.slice(1))
      expect(Object.keys(colorway.spec.parts)).toEqual(['shell']);
  });
});
