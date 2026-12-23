// The glossy fixture is deliberately outside v1's supported matte-product scope.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run, watchDir } from './lib.mjs';

const folder = process.argv[2] || 'calibration-review';
if (!/^[a-z0-9-]+$/.test(folder)) throw Error('Invalid calibration folder');
const result = run(process.execPath, [
  'tools/reconstruction.mjs',
  'process',
  '--video',
  '/runs/synth-glossy/bottle/capture.mp4',
  '--profile',
  'draft',
  '--out',
  `/runs/${folder}/glossy-bottle`,
]);
writeFileSync(join(watchDir(), 'm1-glossy-calibration.log'), result.stdout + result.stderr);
const directory = join(watchDir(), `m1/${folder}/glossy-bottle`);
const state = JSON.parse(readFileSync(join(directory, 'scene_meta.json')));
const surface = JSON.parse(readFileSync(join(directory, 'cleanup/surface_quality.json')));
const metrics = JSON.parse(readFileSync(join(directory, 'cleanup/metrics.json')));
if (!surface.warnings.includes('W_SHINY')) throw Error('Glossy stress fixture did not emit W_SHINY');
if (!result.ok && (state.error_code !== 'E_TRAIN_DIVERGED' || metrics.quality_psnr >= 20))
  throw Error('Unexpected glossy failure; inspect the captured CLI log');
const evidence = {
  passed_warning_check: true,
  pipeline_ready: result.ok,
  quality_rejected: !result.ok,
  masked_psnr: metrics.masked_psnr,
  quality_psnr: metrics.quality_psnr,
  quality_mask: metrics.quality_mask,
  ...surface,
  note: 'Material warning and interior quality are independent. A glossy fixture can pass reconstruction quality; no real-product capture or glossy v1 support is claimed.',
};
writeFileSync(join(watchDir(), 'm1/glossy-warning-evidence.json'), JSON.stringify(evidence, null, 2));
console.log(JSON.stringify(evidence, null, 2));
