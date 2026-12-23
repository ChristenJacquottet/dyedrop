// 1-click in-browser 6-second seamless 360° Dye-Cycle video exporter (1:1 Square or 9:16 Vertical).
// Composites OKLab studio cyclorama + live WebGL2 3DGS canvas + colorway pill via MediaRecorder.

import { backdropHex, easeInOutCubic, hexToRgb } from '@dyedrop/colorway';
import type { Colorway } from '@dyedrop/schemas';
import type { SplatScene, SplatView } from '../scene/types.js';
import type { ColorwayPlayer } from './ColorwayPlayer.js';

export type VideoAspect = '1:1' | '9:16';

export interface ExportVideoOptions {
  view: SplatView;
  player: ColorwayPlayer;
  scene: SplatScene;
  colorways: readonly Colorway[];
  aspect: VideoAspect;
  dark: boolean;
  durationSec?: number;
  fps?: number;
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

export interface ExportVideoResult {
  blob: Blob;
  filename: string;
  mimeType: string;
  frames: number;
}

function pickMimeType(): { mimeType: string; ext: string } | null {
  if (typeof MediaRecorder === 'undefined') return null;
  const candidates = [
    { mimeType: 'video/mp4;codecs=avc1.42E01E', ext: 'mp4' },
    { mimeType: 'video/mp4', ext: 'mp4' },
    { mimeType: 'video/webm;codecs=vp9', ext: 'webm' },
    { mimeType: 'video/webm;codecs=vp8', ext: 'webm' },
    { mimeType: 'video/webm', ext: 'webm' },
  ];
  for (const cand of candidates) {
    if (MediaRecorder.isTypeSupported(cand.mimeType)) return cand;
  }
  return null;
}

function lerpHex(hexA: string, hexB: string, t: number): string {
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  const r = Math.round(((a[0] as number) * (1 - t) + (b[0] as number) * t) * 255);
  const g = Math.round(((a[1] as number) * (1 - t) + (b[1] as number) * t) * 255);
  const bl = Math.round(((a[2] as number) * (1 - t) + (b[2] as number) * t) * 255);
  return `rgb(${r}, ${g}, ${bl})`;
}

export function isVideoExportSupported(): boolean {
  return (
    typeof MediaRecorder !== 'undefined' &&
    typeof HTMLCanvasElement !== 'undefined' &&
    typeof HTMLCanvasElement.prototype.captureStream === 'function' &&
    pickMimeType() !== null
  );
}

/**
 * Render a 6-second seamless 360° dye-cycle video directly in the browser.
 * Zero GPU server required.
 */
export async function exportDyeCycleVideo(options: ExportVideoOptions): Promise<ExportVideoResult> {
  const chosen = pickMimeType();
  if (!chosen) {
    throw new Error('This browser does not support in-browser video recording (MediaRecorder).');
  }
  const sourceCanvas = options.view.getCanvas?.();
  if (!sourceCanvas) {
    throw new Error('3D viewport canvas is not ready for export.');
  }

  const fps = options.fps ?? 24;
  const durationSec = options.durationSec ?? 6;
  const totalFrames = Math.max(24, Math.round(fps * durationSec));
  const width = options.aspect === '1:1' ? 720 : 540;
  const height = options.aspect === '1:1' ? 720 : 960;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = width;
  outCanvas.height = height;
  const ctx = outCanvas.getContext('2d');
  if (!ctx) throw new Error('Unable to initialize 2D composite canvas.');

  const activeList = options.colorways.length > 0 ? options.colorways : options.scene.colorways;
  const baked = activeList.map((cw) => ({
    cw,
    colors: options.player.bakeColorway(cw.spec),
    backdrop: backdropHex(cw.swatch_hex, options.dark ? 'dark' : 'light'),
  }));

  const stream = outCanvas.captureStream(fps);
  const chunks: BlobPart[] = [];
  const recorder = new MediaRecorder(stream, {
    mimeType: chosen.mimeType,
    videoBitsPerSecond: 4_000_000,
  });
  recorder.ondataavailable = (ev) => {
    if (ev.data.size > 0) chunks.push(ev.data);
  };

  const stopped = new Promise<void>((resolve, reject) => {
    recorder.onstop = () => resolve();
    recorder.onerror = () => reject(new Error('Browser video encoder failed.'));
  });

  options.view.setAutoRotate?.(false);
  recorder.start();

  const frameDelayMs = Math.max(12, Math.round(1000 / fps));
  const numCw = baked.length;

  try {
    for (let f = 0; f < totalFrames; f++) {
      if (options.signal?.aborted) {
        throw new Error('Export cancelled.');
      }
      const frac = f / totalFrames;
      const azimuth = 0.56 + frac * Math.PI * 2;
      const elevation = 0.28 + 0.05 * Math.sin(frac * Math.PI * 2);
      options.view.setCameraOrbit?.(azimuth, elevation, options.aspect === '9:16' ? 1.18 : 1.0);

      let bgColor: string;
      let pillName: string;
      let pillHex: string;

      if (numCw === 1) {
        const only = baked[0];
        if (!only) continue;
        options.player.show(only.cw.spec);
        bgColor = only.backdrop;
        pillName = only.cw.name;
        pillHex = only.cw.swatch_hex;
      } else {
        const pos = frac * numCw;
        const seg = Math.floor(pos) % numCw;
        const nextSeg = (seg + 1) % numCw;
        const localT = pos - Math.floor(pos);
        const hold = 0.44;
        const from = baked[seg];
        const to = baked[nextSeg];
        if (!from || !to) continue;
        if (localT <= hold) {
          options.player.presentSweep(from.colors, from.colors, 0);
          bgColor = from.backdrop;
          pillName = from.cw.name;
          pillHex = from.cw.swatch_hex;
        } else {
          const u = easeInOutCubic((localT - hold) / (1 - hold));
          options.player.presentSweep(from.colors, to.colors, u);
          bgColor = lerpHex(from.backdrop, to.backdrop, u);
          pillName = u < 0.5 ? from.cw.name : to.cw.name;
          pillHex = u < 0.5 ? from.cw.swatch_hex : to.cw.swatch_hex;
        }
      }

      options.view.renderNow?.();

      // Draw studio cyclorama backdrop.
      ctx.fillStyle = bgColor;
      ctx.fillRect(0, 0, width, height);
      const grad = ctx.createRadialGradient(
        width * 0.5,
        height * 0.46,
        width * 0.08,
        width * 0.5,
        height * 0.5,
        Math.max(width, height) * 0.68,
      );
      grad.addColorStop(0, 'rgba(255,255,255,0.16)');
      grad.addColorStop(1, 'rgba(0,0,0,0.08)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);

      // Center-fit WebGL2 3DGS canvas onto output frame.
      const srcRatio = sourceCanvas.width / Math.max(sourceCanvas.height, 1);
      const dstRatio = width / height;
      let drawW = width;
      let drawH = height;
      if (srcRatio > dstRatio) {
        drawH = width / srcRatio;
      } else {
        drawW = height * srcRatio;
      }
      const dx = (width - drawW) * 0.5;
      const dy = (height - drawH) * 0.5;
      ctx.drawImage(sourceCanvas, dx, dy, drawW, drawH);

      // Subtle studio wordmark & active colorway swatch pill.
      const ink = options.dark ? 'rgba(255,255,255,0.88)' : 'rgba(18,20,24,0.85)';
      const pillBg = options.dark ? 'rgba(22,24,28,0.72)' : 'rgba(250,250,248,0.82)';
      ctx.font = '600 18px system-ui, -apple-system, sans-serif';
      ctx.fillStyle = ink;
      ctx.fillText('Dyedrop', 24, 38);

      ctx.font = '500 15px system-ui, -apple-system, sans-serif';
      const labelWidth = ctx.measureText(pillName).width;
      const pillW = labelWidth + 46;
      const pillH = 34;
      const px = 24;
      const py = height - 56;
      ctx.fillStyle = pillBg;
      ctx.beginPath();
      ctx.roundRect(px, py, pillW, pillH, 17);
      ctx.fill();

      ctx.fillStyle = pillHex;
      ctx.beginPath();
      ctx.arc(px + 18, py + pillH * 0.5, 7, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = ink;
      ctx.fillText(pillName, px + 34, py + 22);

      options.onProgress?.((f + 1) / totalFrames);
      await new Promise((r) => window.setTimeout(r, frameDelayMs));
    }
  } finally {
    if (recorder.state !== 'inactive') recorder.stop();
    await stopped.catch(() => {});
    for (const track of stream.getTracks()) track.stop();
    options.player.restore();
    options.view.setAutoRotate?.(true);
  }

  const blob = new Blob(chunks, { type: chosen.mimeType });
  const slug =
    options.scene.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'product';
  return {
    blob,
    filename: `dyedrop-${slug}-dye-cycle-${options.aspect.replace(':', 'x')}.${chosen.ext}`,
    mimeType: chosen.mimeType,
    frames: totalFrames,
  };
}
