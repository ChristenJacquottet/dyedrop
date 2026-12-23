import type { Colorway, ScenePart } from '@dyedrop/schemas';

/**
 * A product loaded for editing: per-Gaussian arrays plus the manifest fields the
 * studio needs. Every source (pre-baked .spz demos, an imported .ply/.spz splat,
 * or the procedural fallback) produces this shape, and every renderer consumes it.
 */
export interface SplatScene {
  id?: string;
  name: string;
  count: number;
  /** xyz per Gaussian, product standing on y = 0. */
  positions: Float32Array;
  /** Log-scales (sx, sy, sz) per Gaussian when loaded from 3DGS .spz/.ply. */
  scales?: Float32Array;
  /** Normalized (w, x, y, z) quaternions per Gaussian when loaded from 3DGS .spz/.ply. */
  quats?: Float32Array;
  /** Alpha opacity in [0, 1] per Gaussian. */
  opacities?: Float32Array;
  /** DC color coefficients, 3 per Gaussian (SPEC §11.1). */
  fdc: Float32Array;
  labels: Uint8Array;
  /** 0–255. */
  membership: Uint8Array;
  /** Optional per-Gaussian lock flags (1 = locked logo/label). */
  locked?: Uint8Array;
  /** Height normalized to [0,1] over the product, for the dye sweep. */
  height: Float32Array;
  /** Radius of the product's bounding sphere, centered at `center`. */
  radius: number;
  center: [number, number, number];
  /** Ground footprint half-extents (rx, rz) for contact shadow sizing. */
  footprint?: [number, number];
  parts: ScenePart[];
  colorways: Colorway[];
  /** Where the scene came from, shown in the interface. */
  note: string;
}

/** What a viewer implements. GaussianSplatView renders real anisotropic 3D Gaussians. */
export interface SplatView {
  setScene(scene: SplatScene): void;
  /** Display colors, sRGB-encoded rgb, 3 floats per Gaussian. The view keeps the reference. */
  setColors(rgb: Float32Array): void;
  getCanvas?(): HTMLCanvasElement;
  setAutoRotate?(enabled: boolean): void;
  setCameraOrbit?(azimuthRad: number, elevationRad: number, distanceScale?: number): void;
  renderNow?(): void;
  dispose(): void;
}
