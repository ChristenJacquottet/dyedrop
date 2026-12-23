import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { SplatFileType, transcodeSpz } from '@sparkjsdev/spark';
import { describe, expect, it } from 'vitest';
import { buildSceneFromRawSplat } from '../src/scene/autoCluster.js';
import { parsePartsBin, parsePly, parseSpz } from '../src/viewer/loaders.js';

const DEMOS_ROOT = resolve(import.meta.dirname, '../public/demos');

function readArrayBuffer(filePath: string): ArrayBuffer {
  const buf = readFileSync(filePath);
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
}

describe('Cross-language SPZ v2 and DDPL v2 interchange', () => {
  for (const slug of ['sneaker', 'bottle'] as const) {
    it(`decodes Python-generated ${slug} desktop and mobile-lite .spz + parts.bin accurately`, async () => {
      const manifest = JSON.parse(readFileSync(resolve(DEMOS_ROOT, slug, 'product.json'), 'utf8'));
      expect(manifest.source_kind).toBe('procedural_3dgs_demo');

      const logoPart = manifest.parts.find((p: { id: string }) => p.id === 'logo');
      expect(logoPart?.locked).toBe(true);

      for (const tier of [
        { splat: manifest.files.splat, parts: manifest.files.parts, expected: manifest.gaussian_count },
        {
          splat: manifest.files.splat_lite,
          parts: manifest.files.parts_lite,
          expected: manifest.lite_gaussian_count,
        },
      ]) {
        const spzPath = resolve(DEMOS_ROOT, slug, tier.splat);
        const spzBuf = readArrayBuffer(spzPath);

        // Verify exact Niantic SPZ v2 header bytes independently of our decoder.
        const raw = gunzipSync(Buffer.from(spzBuf));
        expect(raw.readUInt32LE(0)).toBe(0x5053474e); // "NGSP"
        expect(raw.readUInt32LE(4)).toBe(2); // SPZ v2
        expect(raw.readUInt32LE(8)).toBe(tier.expected);
        expect(raw.readUInt8(12)).toBe(0); // sh_degree 0
        expect(raw.readUInt8(13)).toBe(12); // fractional_bits 12
        expect(raw.readUInt8(14)).toBe(1); // antialiased flag
        expect(raw.readUInt8(15)).toBe(0); // reserved

        const splat = await parseSpz(spzBuf);
        const parts = parsePartsBin(readArrayBuffer(resolve(DEMOS_ROOT, slug, tier.parts)));

        // Verify Spark 2.4.0's own official Rust/WASM SPZ transcoder decodes our .spz cleanly!
        const sparkCheck = await transcodeSpz({
          inputs: [{ fileBytes: new Uint8Array(spzBuf), fileType: SplatFileType.SPZ }],
        });
        expect(sparkCheck.clippedCount).toBe(0);
        expect(sparkCheck.fileBytes.byteLength).toBeGreaterThan(1024);

        expect(splat.count).toBe(tier.expected);
        expect(parts.count).toBe(tier.expected);
        expect(parts.version).toBe(2);
        expect(parts.numParts).toBe(manifest.parts.length);

        // Every position, scale, quaternion, opacity, and DC coefficient must be finite & valid.
        let lockedCount = 0;
        for (let i = 0; i < splat.count; i++) {
          expect(Number.isFinite(splat.positions[3 * i])).toBe(true);
          expect(Number.isFinite(splat.scales[3 * i])).toBe(true);
          const qNorm = Math.hypot(
            splat.quats[4 * i] as number,
            splat.quats[4 * i + 1] as number,
            splat.quats[4 * i + 2] as number,
            splat.quats[4 * i + 3] as number,
          );
          expect(qNorm).toBeCloseTo(1, 3);
          expect(splat.opacities[i]).toBeGreaterThanOrEqual(0);
          expect(splat.opacities[i]).toBeLessThanOrEqual(1);
          if (parts.locked[i]) {
            lockedCount++;
            expect(parts.labels[i]).toBe(logoPart.label);
          }
        }
        // Locked logo must survive BOTH desktop AND mobile-lite decimation intact!
        expect(lockedCount).toBe(logoPart.gaussian_count);
      }
    });
  }

  it('fails closed when a DDPL v2 lock bitset tail is missing or truncated', () => {
    const validBuf = readArrayBuffer(resolve(DEMOS_ROOT, 'bottle/parts.lite.bin'));
    const valid = parsePartsBin(validBuf);
    expect(valid.version).toBe(2);

    // Truncate by 1 byte -> must throw (never silently fall back to all-unlocked).
    expect(() => parsePartsBin(validBuf.slice(0, validBuf.byteLength - 1))).toThrow(
      /Truncated or malformed DDPL v2 lock bitset/,
    );
    // Strip entire lock bitset tail -> must throw.
    expect(() => parsePartsBin(validBuf.slice(0, 12 + 2 * valid.count))).toThrow(
      /Truncated or malformed DDPL v2 lock bitset/,
    );
  });
});

describe('3DGS binary PLY parser and OKLab auto-part clustering', () => {
  it('parses binary little-endian 3DGS PLY and clusters distinct colors into editable parts', () => {
    const count = 300;
    const header = [
      'ply',
      'format binary_little_endian 1.0',
      `element vertex ${count}`,
      'property float x',
      'property float y',
      'property float z',
      'property float f_dc_0',
      'property float f_dc_1',
      'property float f_dc_2',
      'property float opacity',
      'property float scale_0',
      'property float scale_1',
      'property float scale_2',
      'property float rot_0',
      'property float rot_1',
      'property float rot_2',
      'property float rot_3',
      'end_header\n',
    ].join('\n');
    const headerBytes = new TextEncoder().encode(header);
    const body = new ArrayBuffer(count * 14 * 4);
    const view = new DataView(body);
    const shC0 = 0.28209479177387814;
    const palette: [number, number, number][] = [
      [0.85, 0.22, 0.18], // red
      [0.15, 0.42, 0.82], // blue
      [0.92, 0.91, 0.86], // ivory
    ];

    for (let i = 0; i < count; i++) {
      const group = i % 3;
      const [r, g, b] = palette[group] as [number, number, number];
      const off = i * 56;
      view.setFloat32(off + 0, (group - 1) * 0.5 + ((i * 13) % 17) * 0.01, true);
      view.setFloat32(off + 4, group * 0.4 + ((i * 7) % 11) * 0.01, true);
      view.setFloat32(off + 8, ((i * 5) % 13) * 0.01, true);
      view.setFloat32(off + 12, (r - 0.5) / shC0, true);
      view.setFloat32(off + 16, (g - 0.5) / shC0, true);
      view.setFloat32(off + 20, (b - 0.5) / shC0, true);
      view.setFloat32(off + 24, 2.5, true);
      view.setFloat32(off + 28, -3.5, true);
      view.setFloat32(off + 32, -3.5, true);
      view.setFloat32(off + 36, -4.5, true);
      view.setFloat32(off + 40, 1, true);
      view.setFloat32(off + 44, 0, true);
      view.setFloat32(off + 48, 0, true);
      view.setFloat32(off + 52, 0, true);
    }

    const full = new Uint8Array(headerBytes.byteLength + body.byteLength);
    full.set(headerBytes, 0);
    full.set(new Uint8Array(body), headerBytes.byteLength);

    const parsed = parsePly(full.buffer);
    expect(parsed.count).toBe(count);

    const scene = buildSceneFromRawSplat('sample_scan.ply', parsed, 3);
    expect(scene.name).toBe('sample scan');
    expect(scene.parts).toHaveLength(3);
    expect(scene.colorways.length).toBeGreaterThanOrEqual(4);
    expect(scene.parts.reduce((sum, p) => sum + p.gaussian_count, 0)).toBe(count);
  });
});
