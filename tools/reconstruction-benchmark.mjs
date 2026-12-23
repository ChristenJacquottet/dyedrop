// Wall time and sampled whole-device VRAM, alongside per-stage PyTorch peaks.
import { execFile, spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { ROOT, watchDir } from './lib.mjs';

const fixture = process.argv[2];
const folder = process.argv[3] || 'reconstruction-mat';
if (!['shoe', 'bottle'].includes(fixture)) throw Error('Use shoe or bottle');
if (!/^[a-z0-9-]+$/.test(folder)) throw Error('Invalid run folder');
if (process.env.DYEDROP_RECONSTRUCTION_SOURCE)
  throw Error('Formal benchmark requires the baked image, without a source overlay');
const exec = promisify(execFile);
const image = await exec('docker', ['image', 'inspect', 'dyedrop-reconstruction:m1', '--format', '{{.Id}}']);
const imageId = image.stdout.trim();
const directory = join(watchDir(), 'm1', 'benchmarks');
mkdirSync(directory, { recursive: true });
let sampling = false;
const samples = [];
async function sample() {
  if (sampling) return;
  sampling = true;
  try {
    const result = await exec('nvidia-smi', [
      '--query-gpu=index,name,memory.used,memory.total',
      '--format=csv,noheader,nounits',
    ]);
    const fields = result.stdout
      .trim()
      .split('\n')[0]
      .split(',')
      .map((s) => s.trim());
    samples.push({
      time: new Date().toISOString(),
      index: fields[0],
      name: fields[1],
      used_mib: Number(fields[2]),
      total_mib: Number(fields[3]),
    });
  } finally {
    sampling = false;
  }
}
await sample();
const timer = setInterval(() => {
  sample().catch(() => {});
}, 250);
const started = performance.now();
const logFile = openSync(join(directory, `${fixture}.log`), 'w');
const child = spawn(
  process.execPath,
  [
    'tools/reconstruction.mjs',
    'process',
    '--video',
    `/runs/synth-mat/${fixture}/capture.mp4`,
    '--profile',
    'draft',
    '--out',
    `/runs/${folder}/${fixture}`,
  ],
  {
    cwd: ROOT,
    env: { ...process.env, DYEDROP_RECONSTRUCTION_IMAGE_ID: imageId },
    stdio: ['ignore', logFile, logFile],
  },
);
const code = await new Promise((resolve, reject) => {
  child.on('error', reject);
  child.on('close', resolve);
});
clearInterval(timer);
closeSync(logFile);
await sample();
const record = {
  fixture,
  run: `${folder}/${fixture}`,
  exit_code: code,
  image_id: imageId,
  seconds: (performance.now() - started) / 1000,
  vram: { baseline_mib: samples[0].used_mib, peak_mib: Math.max(...samples.map((s) => s.used_mib)), samples },
  notes:
    '250 ms sampled whole-device memory includes desktop/context/other processes. Per-stage PyTorch allocated/reserved peaks are in scene_meta.json; cold JIT and warm cache timings differ.',
};
writeFileSync(join(directory, `${fixture}.json`), JSON.stringify(record, null, 2));
console.log(JSON.stringify({ ...record, vram: { ...record.vram, samples: samples.length } }, null, 2));
process.exit(code ?? 1);
