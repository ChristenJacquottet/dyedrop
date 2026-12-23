// Real SIGKILL through the normal capture command; no test-only trainer controls.
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { ROOT, run, watchDir } from './lib.mjs';

const fixture = process.argv[2] || 'shoe';
const folder = process.argv[3] || 'reconstruction-mat';
if (!['shoe', 'bottle'].includes(fixture)) throw Error('Use shoe or bottle');
if (!/^[a-z0-9-]+$/.test(folder)) throw Error('Invalid source folder');
const source = join(watchDir(), 'm1', folder, fixture);
if (JSON.parse(readFileSync(join(source, 'scene_meta.json'))).status !== 'ready')
  throw Error('Complete the baked-image mat reconstruction first');
const suite = `resume-${fixture}-${randomUUID()}`;
const root = join(watchDir(), 'm1', suite);
mkdirSync(root);
const inspectedImage = run('docker', ['image', 'inspect', 'dyedrop-reconstruction:m1']);
if (!inspectedImage.ok) throw Error(inspectedImage.stderr);
const imageId = JSON.parse(inspectedImage.stdout)[0].Id;
const records = { image_id: imageId };
function invoke(kind, name) {
  const environment = {
    ...process.env,
    DYEDROP_RECONSTRUCTION_CONTAINER: name,
    DYEDROP_RECONSTRUCTION_IMAGE_ID: imageId,
  };
  delete environment.DYEDROP_RECONSTRUCTION_SOURCE;
  const child = spawn(
    process.execPath,
    [
      'tools/reconstruction.mjs',
      'process',
      '--video',
      `/runs/synth-mat/${fixture}/capture.mp4`,
      '--out',
      `/runs/${suite}/${kind}`,
      '--profile',
      'draft',
      '--until',
      'train',
    ],
    { cwd: ROOT, env: environment, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let output = '';
  child.stdout.on('data', (chunk) => {
    output += chunk;
  });
  child.stderr.on('data', (chunk) => {
    output += chunk;
  });
  const finished = new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => {
      writeFileSync(join(root, `${kind}-${name}.log`), output);
      resolve(code);
    });
  });
  return { child, finished };
}
for (const kind of ['reference', 'interrupted']) {
  const directory = join(root, kind);
  mkdirSync(directory);
  for (const stage of ['.dyedrop-run.json', 'ingest', 'frames', 'masks', 'sfm', 'normalize'])
    cpSync(join(source, stage), join(directory, stage), { recursive: true });
}
console.log(`Resume verification directory: .watch/m1/${suite}`);
const reference = invoke('reference', `dyedrop-m1-reference-${randomUUID()}`);
if ((await reference.finished) !== 0) throw Error('Uninterrupted reference failed');
const referenceMeta = JSON.parse(readFileSync(join(root, 'reference', 'scene_meta.json')));
if (['ingest', 'frames', 'masks', 'sfm', 'normalize'].some((stage) => !referenceMeta.stages[stage].skipped))
  throw Error('Source stages are stale; complete the current-image source reconstruction first');
const name = `dyedrop-m1-killed-${randomUUID()}`;
const interrupted = invoke('interrupted', name);
const directory = join(root, 'interrupted', 'train');
const deadline = Date.now() + 600_000;
let killed = false;
while (Date.now() < deadline && interrupted.child.exitCode === null) {
  await setTimeout(150);
  let progress;
  try {
    progress = JSON.parse(readFileSync(join(directory, 'progress.json')));
  } catch {
    continue;
  }
  if (progress.step < 5100 || !existsSync(join(directory, 'checkpoint.pt'))) continue;
  const inspection = run('docker', ['inspect', name]);
  if (!inspection.ok) throw Error('Owned verification container disappeared');
  const container = JSON.parse(inspection.stdout)[0];
  if (
    container.Config.Labels['com.dyedrop.verification'] !== 'checkpoint-resume' ||
    !container.Config.Cmd.includes(`/runs/${suite}/interrupted`)
  )
    throw Error('Container ownership check failed; no process was killed');
  records.killed_progress = progress;
  records.checkpoint_sha256 = createHash('sha256')
    .update(readFileSync(join(directory, 'checkpoint.pt')))
    .digest('hex');
  const result = run('docker', ['kill', name]);
  if (!result.ok) throw Error(result.stderr);
  killed = true;
  break;
}
const killedExit = await interrupted.finished;
if (!killed || killedExit === 0 || existsSync(join(directory, '_done.json')))
  throw Error('Did not observe a real incomplete-stage kill');
console.log(`Killed after step ${records.killed_progress.step}; restarting the same capture command`);
const restarted = invoke('interrupted', `dyedrop-m1-restarted-${randomUUID()}`);
if ((await restarted.finished) !== 0) throw Error('Checkpoint restart failed');
records.resume = JSON.parse(readFileSync(join(directory, 'resume.json')));
records.checkpoint_unchanged =
  records.checkpoint_sha256 ===
  createHash('sha256')
    .update(readFileSync(join(directory, 'checkpoint.pt')))
    .digest('hex');
const expectedStates = [
  'params',
  'optimizers',
  'exposure',
  'exposure_optimizer',
  'strategy',
  'rng_cpu',
  'rng_cuda',
  'rng_numpy',
  'rng_python',
  'schedule_step',
];
if (
  records.resume.loaded_step !== 5000 ||
  !records.checkpoint_unchanged ||
  expectedStates.some((key) => !/^[a-f0-9]{64}$/.test(records.resume.verified_state_sha256[key] || ''))
)
  throw Error('Checkpoint evidence is incomplete');
records.suite = suite;
records.passed_state_restore = true;
writeFileSync(join(root, 'evidence.json'), JSON.stringify(records, null, 2));
const comparison = run('docker', [
  'run',
  '--rm',
  '--network',
  'none',
  '--gpus',
  'all',
  '--cpus',
  '16',
  '--memory',
  '24g',
  '--mount',
  `type=bind,source=${join(watchDir(), 'models')},target=/models`,
  '--mount',
  `type=bind,source=${join(watchDir(), 'm1')},target=/runs`,
  '--mount',
  `type=bind,source=${join(ROOT, 'services/worker/reconstruction')},target=/verification,readonly`,
  imageId,
  'python',
  '/verification/compare_resume.py',
  `/runs/${suite}`,
]);
writeFileSync(join(root, 'comparison.log'), comparison.stdout + comparison.stderr);
if (!comparison.ok) throw Error(`Final-state comparison failed; inspect .watch/m1/${suite}`);
console.log(comparison.stdout);
