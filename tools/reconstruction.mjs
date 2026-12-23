// Explicit M1 container commands. No ports, cloud services, or database credentials.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { mainCheckout, ROOT, run, watchDir } from './lib.mjs';

const operation = process.argv[2];
const pinnedImage = process.env.DYEDROP_RECONSTRUCTION_IMAGE_ID;
if (pinnedImage && !/^sha256:[a-f0-9]{64}$/.test(pinnedImage)) throw Error('Invalid verification image ID');
const image = operation === 'process' && pinnedImage ? pinnedImage : 'dyedrop-reconstruction:m1';
const rest = process.argv.slice(3);
const cache = join(watchDir(), 'models');
const runs = join(watchDir(), 'm1');
mkdirSync(cache, { recursive: true });
mkdirSync(runs, { recursive: true });
function execute(command, args) {
  const result = run(command, args, { stdio: 'inherit' });
  if (!result.ok) process.exit(1);
}
const container = [
  'run',
  '--rm',
  '--init',
  '--gpus',
  'all',
  '--cpus',
  '16',
  '--memory',
  '24g',
  '--shm-size',
  '2g',
  '--mount',
  `type=bind,source=${cache},target=/models`,
  '--mount',
  `type=bind,source=${runs},target=/runs`,
];
if (process.env.DYEDROP_RECONSTRUCTION_CONTAINER) {
  const name = process.env.DYEDROP_RECONSTRUCTION_CONTAINER;
  if (!/^dyedrop-m1-[a-z0-9-]+$/.test(name)) throw Error('Invalid verification container name');
  container.push('--name', name, '--label', 'com.dyedrop.verification=checkpoint-resume');
}
if (operation !== 'models') container.push('--network', 'none');
if (operation === 'image' || operation === 'image-runtime') {
  const runtime = 'dyedrop-reconstruction-runtime:m1';
  const files = [
    'services/worker/Dockerfile.reconstruction-base',
    'services/worker/reconstruction/requirements.lock',
    'services/worker/reconstruction/build_numpy.py',
    ...readdirSync(join(ROOT, 'services/worker/reconstruction/notices'))
      .sort()
      .map((file) => `services/worker/reconstruction/notices/${file}`),
  ];
  const hashFrom = (base, normalizeEol = false) => {
    const digest = createHash('sha256');
    for (const file of files) {
      const content = readFileSync(join(base, file));
      digest.update(file).update(normalizeEol ? content.toString('utf8').replaceAll('\r\n', '\n') : content);
    }
    return digest.digest('hex');
  };
  const lfHash = hashFrom(ROOT, true);
  const validHashes = new Set([lfHash, hashFrom(ROOT, false)]);
  const mainRoot = mainCheckout();
  if (
    mainRoot !== ROOT &&
    files.every((file) => existsSync(join(mainRoot, file))) &&
    hashFrom(mainRoot, true) === lfHash
  ) {
    validHashes.add(hashFrom(mainRoot, false));
  }
  const inspection = run('docker', ['image', 'inspect', runtime]);
  const current = inspection.ok ? JSON.parse(inspection.stdout)[0] : null;
  const currentLabel = current?.Config.Labels?.['org.dyedrop.runtime-source'];
  let runtimeSource = lfHash;
  if (operation === 'image-runtime' || !validHashes.has(currentLabel))
    execute('docker', [
      'build',
      '-f',
      'services/worker/Dockerfile.reconstruction-base',
      '--label',
      `org.dyedrop.runtime-source=${lfHash}`,
      '-t',
      runtime,
      '.',
    ]);
  else {
    runtimeSource = currentLabel;
    console.log(`Reusing verified GPU runtime ${current.Id}`);
  }
  execute('docker', [
    'build',
    '-f',
    'services/worker/Dockerfile.reconstruction',
    '--build-arg',
    `RUNTIME_SOURCE=${runtimeSource}`,
    '-t',
    image,
    '.',
  ]);
} else if (['synth', 'encode-synth', 'synth-mat', 'encode-synth-mat', 'synth-glossy'].includes(operation)) {
  const kind = rest[0];
  const folder = operation.endsWith('-mat')
    ? 'synth-mat'
    : operation.endsWith('-glossy')
      ? 'synth-glossy'
      : 'synth';
  const render = operation.startsWith('synth');
  if (!['shoe', 'bottle'].includes(kind)) throw Error('Use synth shoe or synth bottle');
  if (render && existsSync(join(runs, folder, kind, 'capture.mp4')))
    throw Error('Synthetic capture already exists; preserve it and use encode-synth for missing masks');
  if (render)
    execute('docker', [
      ...container,
      '--mount',
      `type=bind,source=${join(ROOT, 'bench/synth')},target=/synth,readonly`,
      image,
      'blender',
      '--background',
      '--python',
      '/synth/generate.py',
      '--',
      '--out',
      `/runs/${folder}`,
      '--kind',
      kind,
      ...(folder !== 'synth' ? ['--mat', '/runs/mat/capture-mat.png'] : []),
      ...(folder === 'synth-glossy' ? ['--glossy'] : []),
      ...rest.slice(1),
    ]);
  if (!existsSync(join(runs, folder, kind, 'capture.mp4')))
    execute('docker', [
      ...container,
      image,
      'ffmpeg',
      '-nostdin',
      '-v',
      'error',
      '-y',
      '-framerate',
      '10',
      '-i',
      `/runs/${folder}/${kind}/rgb/%06d.png`,
      '-vf',
      'fps=30',
      '-c:v',
      'libx264',
      '-crf',
      '16',
      '-pix_fmt',
      'yuv420p',
      `/runs/${folder}/${kind}/capture.mp4`,
    ]);
  if (!existsSync(join(runs, folder, kind, 'foreground.mkv')))
    execute('docker', [
      ...container,
      image,
      'ffmpeg',
      '-nostdin',
      '-v',
      'error',
      '-y',
      '-framerate',
      '10',
      '-i',
      `/runs/${folder}/${kind}/ground_truth/mask_%04d.png`,
      '-vf',
      'fps=30',
      '-c:v',
      'ffv1',
      '-pix_fmt',
      'gray',
      `/runs/${folder}/${kind}/foreground.mkv`,
    ]);
} else if (
  ['doctor', 'models', 'capture-mat', 'process', 'prepare-smoke', 'evaluate-synthetic'].includes(operation)
) {
  // Temporary source overlay for development only; acceptance commands leave it unset.
  if (process.env.DYEDROP_RECONSTRUCTION_SOURCE === '1')
    container.push(
      '--mount',
      `type=bind,source=${join(ROOT, 'services/worker/dyedrop_worker')},target=/source/dyedrop_worker,readonly`,
      '-e',
      'PYTHONPATH=/source',
    );
  if (operation === 'prepare-smoke') {
    execute('docker', [
      ...container,
      image,
      'ffmpeg',
      '-nostdin',
      '-v',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=1280x720:rate=30',
      '-t',
      '15',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '/runs/prepare-smoke.mp4',
    ]);
    execute('docker', [
      ...container,
      image,
      'dyedrop-worker',
      'process',
      '--video',
      '/runs/prepare-smoke.mp4',
      '--out',
      '/runs/prepare-smoke',
      '--until',
      'frames',
    ]);
  } else execute('docker', [...container, image, 'dyedrop-worker', operation, ...rest]);
} else if (['video-check', 'artifacts', 'quality-check'].includes(operation)) {
  const script = {
    'video-check': 'check_video_inputs',
    artifacts: 'check_artifacts',
    'quality-check': 'check_quality_gate',
  }[operation];
  execute('docker', [
    ...container,
    '--mount',
    `type=bind,source=${join(ROOT, 'services/worker/reconstruction')},target=/verification,readonly`,
    image,
    'python',
    `/verification/${script}.py`,
    ...rest,
  ]);
} else {
  throw Error('Use image, doctor, models, synth, or process');
}
