import { createHash } from 'node:crypto';
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';

export const USAGE = 'Usage: node tools/capture-preflight.mjs <local capture> [--out <dir>] [--reconstruct]';

export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function parsePreflightArgs(argv) {
  let capture = null;
  let out = null;
  let reconstruct = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--reconstruct') {
      reconstruct = true;
    } else if (arg === '--out') {
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) throw new Error(USAGE);
      out = next;
      i += 1;
    } else if (arg.startsWith('-')) {
      throw new Error(USAGE);
    } else if (!capture) {
      capture = arg;
    } else {
      throw new Error(USAGE);
    }
  }
  if (!capture) throw new Error(USAGE);
  return { capture, out, reconstruct };
}

export function fileSha256(path) {
  const hash = createHash('sha256');
  const fd = openSync(path, 'r');
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  try {
    let bytes = 0;
    while ((bytes = readSync(fd, buffer, 0, buffer.length, null)) > 0) {
      hash.update(buffer.subarray(0, bytes));
    }
  } finally {
    closeSync(fd);
  }
  return hash.digest('hex');
}

export function prepareOutputDir(outPath, expectedSha256 = null) {
  const target = resolve(outPath);
  if (!existsSync(target)) {
    mkdirSync(target, { recursive: true });
    return target;
  }
  const entries = readdirSync(target);
  if (entries.length === 0) return target;
  const markerPath = join(target, '.dyedrop-run.json');
  if (!existsSync(markerPath)) {
    throw new Error('Output directory is not an owned reconstruction run; existing files preserved');
  }
  let marker;
  try {
    marker = JSON.parse(readFileSync(markerPath, 'utf8'));
  } catch {
    throw new Error('Corrupt output-directory marker; existing files preserved');
  }
  if (marker?.format !== 'dyedrop-reconstruction-v1') {
    throw new Error('Unknown output-directory marker; existing files preserved');
  }
  if (expectedSha256 && marker.video_sha256 && marker.video_sha256 !== expectedSha256) {
    throw new Error('Output directory belongs to a different capture file; choose a fresh --out folder');
  }
  return target;
}

function sampleSelectedFrames(framesStage) {
  const indices = framesStage?.indices ?? [];
  const fps = framesStage?.fps || 30;
  if (!indices.length) return [];
  const sampleCount = Math.min(indices.length, 12);
  return Array.from({ length: sampleCount }, (_, i) => {
    const position = Math.floor((i * (indices.length - 1)) / Math.max(1, sampleCount - 1));
    const file = `frames/images/${String(position + 1).padStart(6, '0')}.jpg`;
    const timestamp = (indices[position] / fps).toFixed(1);
    return { file, timestamp };
  });
}

function shellQuote(text) {
  return `"${String(text).replaceAll('"', '\\"')}"`;
}

export function renderCaptureReview({
  outputDir,
  capturePath,
  report = null,
  failure = null,
  heldoutFiles = [],
  seedMaskFile = null,
  hasModelPly = false,
}) {
  const status = report?.status ?? (failure ? 'failed' : 'unknown');
  const stages = report?.stages ?? {};
  const sampled = sampleSelectedFrames(stages.frames);
  const warnings = report?.warning_details ?? [];
  const mat = report?.capture_mat ?? null;
  const coverage = report?.coverage ?? null;
  const metrics = report?.metrics ?? stages.cleanup?.metrics ?? null;
  const refinement = report?.segmentation_refinement ?? null;

  const title =
    status === 'ready'
      ? 'Capture reconstruction (draft)'
      : status === 'failed'
        ? 'Capture check stopped'
        : 'Capture preflight';

  const followthroughCommand = `node tools/capture-preflight.mjs ${shellQuote(capturePath)} --out ${shellQuote(outputDir)} --reconstruct`;

  const failureBlock = failure
    ? `<section class="panel alert" aria-label="Capture failure">
  <h2>${escapeHtml(failure.code || report?.error_code || 'E_INTERNAL')}</h2>
  <p><strong>${escapeHtml(failure.message || 'Processing stopped.')}</strong></p>
  ${failure.detail ? `<p class="quiet">Detail: <code>${escapeHtml(failure.detail)}</code></p>` : ''}
  ${failure.guide ? `<p class="quiet">Capture guide section: <code>${escapeHtml(failure.guide)}</code></p>` : ''}
</section>`
    : '';

  const warningsBlock = warnings.length
    ? `<section class="panel" aria-label="Capture guidance">
  <h2>Capture guidance</h2>
  <ul>
    ${warnings
      .map(
        (w) =>
          `<li><strong>${escapeHtml(w.code)}</strong>: ${escapeHtml(w.message)}${w.guide ? ` <span class="quiet">(guide: ${escapeHtml(w.guide)})</span>` : ''}</li>`,
      )
      .join('\n    ')}
  </ul>
</section>`
    : '';

  let scaleSummary = '';
  if (status === 'ready' || coverage || mat) {
    if (mat) {
      const markerCount = Array.isArray(mat.marker_ids) ? mat.marker_ids.length : (mat.markers ?? '?');
      const rmsMm = typeof mat.rms_metres === 'number' ? (mat.rms_metres * 1000).toFixed(3) : 'n/a';
      const radiusM =
        typeof report?.normalized_radius_metres === 'number'
          ? `${report.normalized_radius_metres.toFixed(4)} m`
          : 'n/a';
      scaleSummary = `<p><strong>Mat scale recovered:</strong> layout <code>${escapeHtml(mat.layout ?? 'dyedrop-a4-v1')}</code>, ${escapeHtml(markerCount)} markers / ${escapeHtml(mat.corners ?? '?')} corners, fit RMS ${escapeHtml(rmsMm)} mm, product radius ${escapeHtml(radiusM)}.</p>
  <p class="quiet">Scope note: digital marker recovery does not replace M1 physical validation. Authentic sneaker footage on a printed A4 mat with a ruler-measured 50 mm bar remains open.</p>`;
    } else {
      scaleSummary = `<p><strong>Metric scale unavailable:</strong> normalized on the background plane only (<code>normalized_radius_metres: null</code>). Printed A4 mat validation remains open.</p>`;
    }
  }

  const coverageSummary = coverage
    ? `<p><strong>Camera coverage:</strong> ${Number(coverage.azimuth_coverage_deg).toFixed(1)}° azimuth, ${Number(coverage.min_elevation_deg).toFixed(1)}°–${Number(coverage.max_elevation_deg).toFixed(1)}° elevation${stages.sfm ? `, ${escapeHtml(stages.sfm.registered)} registered views (${Number(stages.sfm.mean_reprojection_error_px).toFixed(3)} px mean reprojection)` : ''}.</p>`
    : '';

  const metricsBlock =
    metrics || scaleSummary || coverageSummary
      ? `<section class="panel" aria-label="Reconstruction readout">
  <h2>Readout and scope</h2>
  ${scaleSummary}
  ${coverageSummary}
  ${
    metrics
      ? `<p><strong>Held-out quality (${escapeHtml(metrics.heldout_frames)} optimization holdout views):</strong> interior PSNR ${Number(metrics.quality_psnr ?? metrics.masked_psnr).toFixed(2)} dB (gate ${Number(metrics.runtime_quality_threshold_db ?? 20).toFixed(1)} dB), whole-mask PSNR ${Number(metrics.masked_psnr).toFixed(2)} dB, SSIM ${Number(metrics.ssim).toFixed(4)}, LPIPS ${Number(metrics.lpips).toFixed(4)}.</p>`
      : ''
  }
  ${
    refinement?.bootstrap_relief_rejected
      ? `<p class="quiet">Segmentation note: center-point bootstrap landed on a flat surface or empty region; SAM 2 re-seeded from ${escapeHtml(refinement.reseed_product_points)} above-plane 3D product points.</p>`
      : ''
  }
  ${
    hasModelPly && stages.cleanup?.after
      ? `<p><strong>Exported model:</strong> <a href="model/splat.ply">model/splat.ply</a> (${escapeHtml(stages.cleanup.after)} Gaussians, SHA-256 <code>${escapeHtml(String(report?.model_sha256 ?? '').slice(0, 16))}…</code>).</p>`
      : ''
  }
</section>`
      : '';

  const preflightBanner =
    status === 'diagnostic_partial'
      ? `<section class="panel" aria-label="Next step">
  <p>Ingest and sharp-frame selection finished. Kept ${escapeHtml(stages.frames?.indices?.length ?? sampled.length)} frames. Times refer to the normalized video.</p>
  <p>Scan the frames for clipped toes or heels, missing angles, glare, motion blur and a moving shoe or mat. Mat scale, camera coverage, reconstruction and milestone acceptance are still untested.</p>
  <p>Continue into offline GPU reconstruction (reuses verified ingest and sharp frames):</p>
  <pre><code>${escapeHtml(followthroughCommand)}</code></pre>
</section>`
      : '';

  const heldoutBlock = heldoutFiles.length
    ? `<section class="panel" aria-label="Held-out reconstruction views">
  <h2>Held-out reconstruction views</h2>
  <div class="grid">
    ${heldoutFiles
      .map(
        (file) =>
          `<figure><a href="${escapeHtml(file)}"><img src="${escapeHtml(file)}" alt="Held-out reconstruction render ${escapeHtml(file)}"></a><figcaption><code>${escapeHtml(file)}</code></figcaption></figure>`,
      )
      .join('\n    ')}
  </div>
</section>`
    : '';

  const maskBlock = seedMaskFile
    ? `<section class="panel" aria-label="Product mask check">
  <h2>Product mask check</h2>
  <p class="quiet">Inspect the seed mask for missing parts, background tiles or a touching hand before accepting a capture.</p>
  <figure class="single"><a href="${escapeHtml(seedMaskFile)}"><img src="${escapeHtml(seedMaskFile)}" alt="Product segmentation seed mask"></a><figcaption><code>${escapeHtml(seedMaskFile)}</code></figcaption></figure>
</section>`
    : '';

  const framesBlock = sampled.length
    ? `<section class="panel" aria-label="Selected frame sample">
  <h2>Selected sharp frames</h2>
  <div class="grid">
    ${sampled
      .map(
        ({ file, timestamp }) =>
          `<figure><a href="${escapeHtml(file)}"><img src="${escapeHtml(file)}" alt="Selected frame at ${escapeHtml(timestamp)} seconds"></a><figcaption>${escapeHtml(timestamp)} s</figcaption></figure>`,
      )
      .join('\n    ')}
  </div>
</section>`
    : '';

  const stageRows = Object.entries(stages);
  const timingBlock = stageRows.length
    ? `<section class="panel" aria-label="Stage timings">
  <h2>Stages</h2>
  <table>
    <thead><tr><th scope="col">Stage</th><th scope="col">Cached</th><th scope="col">Seconds (this run)</th></tr></thead>
    <tbody>
      ${stageRows
        .map(
          ([name, info]) =>
            `<tr><td><code>${escapeHtml(name)}</code></td><td>${info.skipped ? 'Yes (reused)' : 'No'}</td><td>${Number(info.seconds_this_attempt ?? 0).toFixed(2)}</td></tr>`,
        )
        .join('\n      ')}
    </tbody>
  </table>
</section>`
    : '';

  const links = [
    report ? '<a href="scene_meta.json">Worker readout</a>' : null,
    stages.frames ? '<a href="frames/selection.json">Frame selection</a>' : null,
    metrics ? '<a href="cleanup/metrics.json">Quality metrics</a>' : null,
    failure ? '<a href="failure.json">Failure report</a>' : null,
    hasModelPly ? '<a href="model/splat.ply">Gaussian PLY</a>' : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>DyeDrop — ${escapeHtml(title)}</title>
<style>
  :root { color-scheme: light; }
  body { background: #dcdddf; color: #000; font: 1rem/1.5 system-ui, sans-serif; margin: 0 auto; max-width: 76rem; padding: 1.5rem 1rem 3rem; }
  h1, h2 { line-height: 1.2; margin: 0 0 0.75rem; }
  p, ul, pre, table { margin: 0 0 0.75rem; }
  .quiet { color: #5c5f66; font-size: 0.925rem; }
  .panel { background: #f7f7f6; border: 1px solid #c4c6ca; border-radius: 4px; margin: 1rem 0; padding: 1rem 1.25rem; }
  .alert { border-color: #c8102e; border-width: 2px; }
  .alert h2 { color: #c8102e; }
  pre { background: #fff; border: 1px solid #c4c6ca; border-radius: 4px; overflow-x: auto; padding: 0.65rem 0.85rem; }
  code { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
  pre code { overflow-wrap: normal; }
  .grid { display: grid; gap: 1rem; grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr)); }
  figure { margin: 0; }
  figure.single { max-width: 20rem; }
  img { background: #000; border: 1px solid #c4c6ca; display: block; height: auto; width: 100%; }
  figcaption { color: #5c5f66; font-size: 0.875rem; margin-top: 0.35rem; }
  table { border-collapse: collapse; width: 100%; }
  th, td { border-bottom: 1px solid #c4c6ca; padding: 0.4rem 0.5rem; text-align: left; }
  a { color: #000; text-underline-offset: 2px; }
  a:focus-visible { outline: 2px solid #000; outline-offset: 2px; }
</style>
<main>
  <h1>${escapeHtml(title)}</h1>
  <p class="quiet">Source: <code>${escapeHtml(capturePath)}</code> · Status: <code>${escapeHtml(status)}</code></p>
  ${links ? `<p>${links}</p>` : ''}
  ${failureBlock}
  ${preflightBanner}
  ${warningsBlock}
  ${metricsBlock}
  ${heldoutBlock}
  ${maskBlock}
  ${framesBlock}
  ${timingBlock}
</main>
</html>
`;
}

export function writeCaptureReview(outputDir, capturePath, options = {}) {
  const { failed = false, exitCode = null } = options;
  const reviewPath = join(outputDir, 'review.html');
  const metaPath = join(outputDir, 'scene_meta.json');
  const failPath = join(outputDir, 'failure.json');
  const rawReport = existsSync(metaPath) ? JSON.parse(readFileSync(metaPath, 'utf8')) : null;
  let failure = existsSync(failPath) ? JSON.parse(readFileSync(failPath, 'utf8')) : null;
  let report = rawReport;

  // When Docker crashes or OOMs before the worker writes failure.json, never leave
  // a stale review.html from an earlier run on disk.
  if (failed && !failure) {
    const codeText =
      exitCode != null ? `Container exited with status ${exitCode}.` : 'Container stopped unexpectedly.';
    const staleNote = rawReport
      ? ` Prior scene_meta.json (status: ${rawReport.status || 'unknown'}) is from an earlier attempt and may be stale.`
      : '';
    failure = {
      code: 'E_WORKER_CRASHED',
      message:
        'The reconstruction worker terminated before writing failure.json (possible Docker crash or out-of-memory kill).',
      detail: `${codeText}${staleNote}`,
    };
    report = null;
  }

  if (!report && !failure) {
    rmSync(reviewPath, { force: true });
    return null;
  }
  const cleanupDir = join(outputDir, 'cleanup');
  const heldoutFiles = existsSync(cleanupDir)
    ? readdirSync(cleanupDir)
        .filter((name) => /^heldout-\d+\.png$/.test(name))
        .sort()
        .map((name) => `cleanup/${name}`)
    : [];
  const refinedSeed = 'normalize/refined_masks/seed-mask.png';
  const bootstrapSeed = 'masks/seed-mask.png';
  const seedMaskFile = existsSync(join(outputDir, refinedSeed))
    ? refinedSeed
    : existsSync(join(outputDir, bootstrapSeed))
      ? bootstrapSeed
      : null;
  const hasModelPly = existsSync(join(outputDir, 'model/splat.ply'));
  const html = renderCaptureReview({
    outputDir,
    capturePath,
    report,
    failure,
    heldoutFiles,
    seedMaskFile,
    hasModelPly,
  });
  writeFileSync(reviewPath, html);
  return { reviewPath, report, failure };
}
