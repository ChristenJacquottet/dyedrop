// Generated from packages/schemas by `just codegen`. Do not edit.

/**
 * This interface was referenced by `DyedropContracts`'s JSON-Schema
 * via the `definition` "QualityProfile".
 */
export type QualityProfile = 'draft' | 'standard' | 'high';
/**
 * Validate profile agreement for capture and source-model compatibility at enqueue as well as this structural union.
 *
 * This interface was referenced by `DyedropContracts`'s JSON-Schema
 * via the `definition` "JobSubmission".
 */
export type JobSubmission = CaptureJob | SegmentJob | RenderJob | PublishJob;

/**
 * Every document that crosses a boundary between the studio, the worker, the bench and the watch page. Edit here, then run `just codegen`.
 */
export interface DyedropContracts {
  [k: string]: unknown;
}
/**
 * This interface was referenced by `DyedropContracts`'s JSON-Schema
 * via the `definition` "PartEdit".
 */
export interface PartEdit {
  hex: string;
  /**
   * match: take the target's lightness and keep shading. keep: change hue and chroma only.
   */
  lightness?: 'match' | 'keep';
}
/**
 * SPEC §11.2. Parts not listed keep their original color. Locked parts may not appear.
 *
 * This interface was referenced by `DyedropContracts`'s JSON-Schema
 * via the `definition` "ColorwaySpec".
 */
export interface ColorwaySpec {
  version: 1;
  parts: {
    [k: string]: PartEdit;
  };
}
/**
 * This interface was referenced by `DyedropContracts`'s JSON-Schema
 * via the `definition` "Colorway".
 */
export interface Colorway {
  id: string;
  name: string;
  is_original: boolean;
  is_concept: boolean;
  spec: ColorwaySpec;
  swatch_hex: string;
}
/**
 * This interface was referenced by `DyedropContracts`'s JSON-Schema
 * via the `definition` "ScenePart".
 */
export interface ScenePart {
  id: string;
  /**
   * Index into the per-Gaussian label array. 0 is Body.
   */
  label: number;
  name: string;
  locked: boolean;
  source?: 'auto' | 'user';
  /**
   * Reference color, SPEC §11.3.
   *
   * @minItems 3
   * @maxItems 3
   */
  ref_oklab: [number, number, number];
  gaussian_count: number;
}
/**
 * product.json: the manifest of a product bundle (SPEC §8.2). Paths are relative to the bundle directory.
 *
 * This interface was referenced by `DyedropContracts`'s JSON-Schema
 * via the `definition` "Product".
 */
export interface Product {
  version: 1;
  name: string;
  category:
    | 'footwear'
    | 'bag'
    | 'apparel_accessory'
    | 'drinkware'
    | 'homeware'
    | 'electronics_accessory'
    | 'other';
  gaussian_count: number;
  files: {
    /**
     * Full or desktop splat (.spz or .ply).
     */
    splat: string;
    /**
     * Mobile splat.
     */
    splat_lite?: string;
    /**
     * DDPL part labels for `splat`.
     */
    parts: string;
    parts_lite?: string;
    thumbnail?: string;
  };
  /**
   * Height range of the product along +y in splat units, for the dye sweep.
   */
  up_axis?: {
    min: number;
    max: number;
  };
  /**
   * Camera angles the capture covered, in degrees (SPEC §10.2.5).
   */
  coverage?: {
    azimuth_deg?: number;
    elevation_min_deg?: number;
    elevation_max_deg?: number;
  };
  warnings?: string[];
  parts: ScenePart[];
  /**
   * @minItems 1
   */
  colorways: [Colorway, ...Colorway[]];
}
/**
 * SPEC §12.1.
 *
 * This interface was referenced by `DyedropContracts`'s JSON-Schema
 * via the `definition` "RenderSpec".
 */
export interface RenderSpec {
  version: 1;
  kind: 'video' | 'stills';
  preset: 'turntable' | 'hero_push' | 'swoop' | 'dye_cycle' | 'grid' | 'stills';
  aspect: '9:16' | '1:1' | '4:5' | '16:9';
  /**
   * @minItems 1
   * @maxItems 9
   */
  colorway_ids:
    | [string]
    | [string, string]
    | [string, string, string]
    | [string, string, string, string]
    | [string, string, string, string, string]
    | [string, string, string, string, string, string]
    | [string, string, string, string, string, string, string]
    | [string, string, string, string, string, string, string, string]
    | [string, string, string, string, string, string, string, string, string];
  background: {
    type: 'solid' | 'gradient' | 'studio' | 'transparent';
    auto_from_colorway?: boolean;
    /**
     * @maxItems 2
     */
    colors?: [] | [string] | [string, string];
  };
  shadow?: boolean;
  resolution: '720p' | '1080p' | '4k';
}
/**
 * One line of .watch/events.jsonl; local progress and explicitly labeled measurements.
 *
 * This interface was referenced by `DyedropContracts`'s JSON-Schema
 * via the `definition` "WatchEvent".
 */
export interface WatchEvent {
  ts: string;
  /**
   * Task id such as s-01, or `-` for repo-wide tools.
   */
  task: string;
  kind:
    | 'start'
    | 'progress'
    | 'metric'
    | 'artifact'
    | 'question'
    | 'blocked'
    | 'resolved'
    | 'done'
    | 'check';
  msg?: string;
  /**
   * Name of a training or benchmark run (kind metric).
   */
  run?: string;
  step?: number;
  values?: {
    [k: string]: number;
  };
  /**
   * Artifact path relative to .watch/artifacts/.
   */
  path?: string;
  /**
   * Result of a check (kind check).
   */
  ok?: boolean;
  /**
   * Sample records must be excluded from measured charts and acceptance evidence.
   */
  sample?: boolean;
}
/**
 * This interface was referenced by `DyedropContracts`'s JSON-Schema
 * via the `definition` "ProcessCapturePayload".
 */
export interface ProcessCapturePayload {
  video_key: string;
  profile: QualityProfile;
}
/**
 * This interface was referenced by `DyedropContracts`'s JSON-Schema
 * via the `definition` "SegmentPayload".
 */
export interface SegmentPayload {
  view: CameraView;
  /**
   * @minItems 1
   */
  points: [SegmentPoint, ...SegmentPoint[]];
  mode: 'new' | 'add' | 'subtract';
  part_id?: string;
}
export interface CameraView {
  /**
   * @minItems 16
   * @maxItems 16
   */
  matrix_world: [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number
  ];
  /**
   * @minItems 16
   * @maxItems 16
   */
  projection_matrix: [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number
  ];
}
export interface SegmentPoint {
  x: number;
  y: number;
  positive: boolean;
}
/**
 * This interface was referenced by `DyedropContracts`'s JSON-Schema
 * via the `definition` "RenderPayload".
 */
export interface RenderPayload {
  render_id: string;
  spec: RenderSpec;
}
/**
 * This interface was referenced by `DyedropContracts`'s JSON-Schema
 * via the `definition` "PublishPayload".
 */
export interface PublishPayload {
  drop_id: string;
}
/**
 * This interface was referenced by `DyedropContracts`'s JSON-Schema
 * via the `definition` "CaptureJob".
 */
export interface CaptureJob {
  type: 'process_capture';
  queue: 'batch';
  required_profile: QualityProfile;
  payload: ProcessCapturePayload;
}
/**
 * This interface was referenced by `DyedropContracts`'s JSON-Schema
 * via the `definition` "SegmentJob".
 */
export interface SegmentJob {
  type: 'segment_part';
  queue: 'interactive';
  required_profile: QualityProfile;
  payload: SegmentPayload;
}
/**
 * This interface was referenced by `DyedropContracts`'s JSON-Schema
 * via the `definition` "RenderJob".
 */
export interface RenderJob {
  type: 'render';
  queue: 'batch';
  required_profile: QualityProfile;
  payload: RenderPayload;
}
/**
 * This interface was referenced by `DyedropContracts`'s JSON-Schema
 * via the `definition` "PublishJob".
 */
export interface PublishJob {
  type: 'publish';
  queue: 'batch';
  required_profile: QualityProfile;
  payload: PublishPayload;
}
