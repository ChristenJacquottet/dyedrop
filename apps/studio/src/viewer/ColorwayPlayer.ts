// Drives the color engine for one scene: recolors on demand and plays dye sweeps.
// Knows nothing about React or about how colors reach the screen.

import {
  displayColors,
  dyeSweepFrame,
  easeInOutCubic,
  recolorSplatDc,
  resolveEdits,
  SWEEP_DURATION_S,
  type SweepBuffers,
} from '@dyedrop/colorway';
import type { ColorwaySpec } from '@dyedrop/schemas';
import type { SplatScene } from '../scene/types.js';

export interface PlayerStats {
  /** Time to recolor the whole product, ms. */
  recolorMs: number;
  /** Mean time to compute one sweep frame during the last sweep, ms. */
  sweepFrameMs: number;
}

interface Shown {
  spec: ColorwaySpec;
  rgb: Float32Array;
  lab: Float32Array;
}

export class ColorwayPlayer {
  readonly stats: PlayerStats = { recolorMs: 0, sweepFrameMs: 0 };
  private current: Shown;
  private sweep: { buffers: SweepBuffers; to: Shown; start: number; frames: number; ms: number } | null =
    null;
  private readonly frame: Float32Array;

  constructor(
    private readonly scene: SplatScene,
    private readonly present: (rgb: Float32Array) => void,
    private readonly reducedMotion: boolean,
  ) {
    this.frame = new Float32Array(3 * scene.count);
    this.current = this.compute({ version: 1, parts: {} });
    present(this.current.rgb);
  }

  /** Show a colorway immediately (used while the user drags a color). */
  show(spec: ColorwaySpec): void {
    this.sweep = null;
    this.current = this.compute(spec);
    this.present(this.current.rgb);
  }

  /** Dye-sweep from what is on screen to `spec`. */
  sweepTo(spec: ColorwaySpec, now: number): void {
    if (this.sweep) this.current = this.sweep.to;
    const to = this.compute(spec);
    if (this.reducedMotion) {
      this.current = to;
      this.present(to.rgb);
      return;
    }
    const editedLabels = new Set<number>();
    for (const edit of [
      ...resolveEdits(this.scene.parts, this.current.spec),
      ...resolveEdits(this.scene.parts, spec),
    ]) {
      editedLabels.add(edit.label);
    }
    const edited = new Uint8Array(this.scene.count);
    for (let i = 0; i < this.scene.count; i++) {
      edited[i] = editedLabels.has(this.scene.labels[i] as number) ? 1 : 0;
    }
    this.sweep = {
      buffers: {
        count: this.scene.count,
        rgbA: this.current.rgb,
        rgbB: to.rgb,
        labA: this.current.lab,
        labB: to.lab,
        height: this.scene.height,
        edited,
      },
      to,
      start: now,
      frames: 0,
      ms: 0,
    };
  }

  /** Advance the sweep. Call once per animation frame. */
  tick(now: number): void {
    const sweep = this.sweep;
    if (!sweep) return;
    const t = Math.min(1, (now - sweep.start) / (SWEEP_DURATION_S * 1000));
    const started = performance.now();
    dyeSweepFrame(sweep.buffers, easeInOutCubic(t), this.frame);
    sweep.ms += performance.now() - started;
    sweep.frames += 1;
    this.present(this.frame);
    if (t >= 1) {
      this.stats.sweepFrameMs = sweep.ms / sweep.frames;
      this.current = sweep.to;
      this.sweep = null;
      this.present(this.current.rgb);
    }
  }

  get sweeping(): boolean {
    return this.sweep !== null;
  }

  /** Compute and return display RGB + OKLab for any colorway spec without mutating player state. */
  bakeColorway(spec: ColorwaySpec): { rgb: Float32Array; lab: Float32Array; editedLabels: Set<number> } {
    const baked = this.compute(spec);
    const editedLabels = new Set<number>();
    for (const edit of resolveEdits(this.scene.parts, spec)) editedLabels.add(edit.label);
    return { rgb: baked.rgb, lab: baked.lab, editedLabels };
  }

  /** Render an arbitrary sweep blend between two baked colorways straight to the viewer. */
  presentSweep(
    from: { rgb: Float32Array; lab: Float32Array; editedLabels: Set<number> },
    to: { rgb: Float32Array; lab: Float32Array; editedLabels: Set<number> },
    easedProgress: number,
  ): void {
    const edited = new Uint8Array(this.scene.count);
    for (let i = 0; i < this.scene.count; i++) {
      const lbl = this.scene.labels[i] as number;
      edited[i] = from.editedLabels.has(lbl) || to.editedLabels.has(lbl) ? 1 : 0;
    }
    dyeSweepFrame(
      {
        count: this.scene.count,
        rgbA: from.rgb,
        rgbB: to.rgb,
        labA: from.lab,
        labB: to.lab,
        height: this.scene.height,
        edited,
      },
      easedProgress,
      this.frame,
    );
    this.present(this.frame);
  }

  /** Re-render current colorway immediately (e.g. after a video export finishes). */
  restore(): void {
    this.sweep = null;
    this.present(this.current.rgb);
  }

  private compute(spec: ColorwaySpec): Shown {
    const started = performance.now();
    // Filter out any locked parts safely before passing to resolveEdits.
    const unlockedParts: ColorwaySpec['parts'] = {};
    const lockedIds = new Set(this.scene.parts.filter((p) => p.locked).map((p) => p.id));
    for (const [partId, edit] of Object.entries(spec.parts)) {
      if (!lockedIds.has(partId)) unlockedParts[partId] = edit;
    }
    const safeSpec: ColorwaySpec = { version: 1, parts: unlockedParts };
    const edits = resolveEdits(this.scene.parts, safeSpec);
    const fdc = recolorSplatDc(this.scene.fdc, this.scene.labels, this.scene.membership, edits);
    const colors = displayColors(fdc);
    this.stats.recolorMs = performance.now() - started;
    return { spec: safeSpec, ...colors };
  }
}
