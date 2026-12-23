import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  parsePreflightArgs,
  prepareOutputDir,
  renderCaptureReview,
  writeCaptureReview,
} from '../capture-review.mjs';

test('parsePreflightArgs supports optional --out and --reconstruct in any order', () => {
  assert.deepEqual(parsePreflightArgs(['clip.mp4']), {
    capture: 'clip.mp4',
    out: null,
    reconstruct: false,
  });
  assert.deepEqual(parsePreflightArgs(['--reconstruct', 'clip.mov', '--out', 'run-dir']), {
    capture: 'clip.mov',
    out: 'run-dir',
    reconstruct: true,
  });
  for (const invalid of [[], ['clip.mp4', 'extra'], ['clip.mp4', '--out'], ['clip.mp4', '--unknown']]) {
    assert.throws(() => parsePreflightArgs(invalid), /Usage: node tools\/capture-preflight\.mjs/);
  }
});

test('prepareOutputDir preserves unowned directories and mismatched capture hashes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dyedrop-preflight-test-'));
  try {
    assert.equal(prepareOutputDir(dir, 'abc'), dir);
    writeFileSync(join(dir, 'important.txt'), 'keep');
    assert.throws(() => prepareOutputDir(dir, 'abc'), /not an owned reconstruction run/);

    writeFileSync(
      join(dir, '.dyedrop-run.json'),
      JSON.stringify({ format: 'dyedrop-reconstruction-v1', video_sha256: 'hash-one' }),
    );
    assert.equal(prepareOutputDir(dir, 'hash-one'), dir);
    assert.throws(() => prepareOutputDir(dir, 'hash-two'), /belongs to a different capture file/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('renderCaptureReview covers preflight handoff, honest ready result, and escaped failures', () => {
  const preflightHtml = renderCaptureReview({
    outputDir: '/runs/preflight-a',
    capturePath: '/captures/shoe.mp4',
    report: {
      status: 'diagnostic_partial',
      stages: { frames: { indices: [0, 30, 60], fps: 30, skipped: false, seconds_this_attempt: 4.2 } },
    },
  });
  assert.match(preflightHtml, /Capture preflight/);
  assert.match(preflightHtml, /--reconstruct/);
  assert.match(preflightHtml, /frames\/images\/000001\.jpg/);

  const readyHtml = renderCaptureReview({
    outputDir: '/runs/preflight-a',
    capturePath: '/captures/shoe.mp4',
    report: {
      status: 'ready',
      model_sha256: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      capture_mat: null,
      normalized_radius_metres: null,
      coverage: { azimuth_coverage_deg: 196.8, min_elevation_deg: 64.6, max_elevation_deg: 79.2 },
      segmentation_refinement: { bootstrap_relief_rejected: true, reseed_product_points: 796 },
      warning_details: [
        { code: 'W_COVERAGE_BACK', message: 'Film a full circle.', guide: 'coverage' },
        { code: 'W_MAT_SCALE_UNAVAILABLE', message: 'Place the printed mat.', guide: 'mat' },
      ],
      metrics: {
        heldout_frames: 6,
        quality_psnr: 26.4,
        masked_psnr: 23.1,
        ssim: 0.972,
        lpips: 0.038,
        runtime_quality_threshold_db: 20,
      },
      stages: {
        ingest: { skipped: true, seconds_this_attempt: 0 },
        frames: { indices: [0, 30], fps: 30, skipped: true, seconds_this_attempt: 0 },
        sfm: { registered: 55, mean_reprojection_error_px: 0.38, skipped: false, seconds_this_attempt: 90 },
        cleanup: { after: 44120, skipped: false, seconds_this_attempt: 14.2 },
      },
    },
    heldoutFiles: ['cleanup/heldout-000.png'],
    seedMaskFile: 'normalize/refined_masks/seed-mask.png',
    hasModelPly: true,
  });
  assert.match(readyHtml, /Metric scale unavailable/);
  assert.match(readyHtml, /Printed A4 mat validation remains open/);
  assert.match(readyHtml, /Yes \(reused\)/);
  assert.match(readyHtml, /cleanup\/heldout-000\.png/);
  assert.match(readyHtml, /re-seeded from 796 above-plane 3D product points/);

  const matReadyHtml = renderCaptureReview({
    outputDir: '/runs/preflight-mat',
    capturePath: '/captures/synth-shoe.mp4',
    report: {
      status: 'ready',
      capture_mat: {
        layout: 'dyedrop-a4-v1',
        marker_ids: [0, 1, 2, 3, 4, 5, 6, 7, 8, 11, 12, 15],
        corners: 48,
        rms_metres: 0.000355,
      },
      normalized_radius_metres: 0.1748,
      stages: {},
    },
  });
  assert.match(matReadyHtml, /12 markers \/ 48 corners/);
  assert.match(matReadyHtml, /ruler-measured 50 mm bar remains open/);

  const dir = mkdtempSync(join(tmpdir(), 'dyedrop-review-fail-'));
  try {
    writeFileSync(
      join(dir, 'failure.json'),
      JSON.stringify({
        code: 'E_VIDEO_TOO_SHORT',
        message: 'Videos need to be between 15 seconds and 3 minutes.',
        detail: 'Duration <script>alert(1)</script>',
        guide: 'length',
      }),
    );
    const written = writeCaptureReview(dir, 'short<clip>.mov');
    assert.ok(written?.reviewPath);
    const failHtml = renderCaptureReview({
      outputDir: dir,
      capturePath: 'short<clip>.mov',
      failure: written.failure,
    });
    assert.match(failHtml, /E_VIDEO_TOO_SHORT/);
    assert.doesNotMatch(failHtml, /<script>/);
    assert.match(failHtml, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('writeCaptureReview removes or overwrites stale review.html after crash before failure.json', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dyedrop-review-stale-'));
  try {
    const reviewPath = join(dir, 'review.html');
    writeFileSync(reviewPath, '<html><body>stale ready report</body></html>');
    assert.equal(writeCaptureReview(dir, 'clip.mp4'), null);
    assert.equal(existsSync(reviewPath), false);

    // Simulate a prior preflight scene_meta.json + review.html followed by a Docker OOM kill (137)
    // before the worker could write failure.json.
    writeFileSync(join(dir, 'scene_meta.json'), JSON.stringify({ status: 'diagnostic_partial', stages: {} }));
    writeFileSync(reviewPath, '<html><body>stale partial report</body></html>');
    const crashed = writeCaptureReview(dir, 'clip.mp4', { failed: true, exitCode: 137 });
    assert.ok(crashed?.reviewPath);
    assert.equal(crashed.failure?.code, 'E_WORKER_CRASHED');
    const html = readFileSync(reviewPath, 'utf8');
    assert.match(html, /E_WORKER_CRASHED/);
    assert.match(html, /status 137/);
    assert.doesNotMatch(html, /stale partial report/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
