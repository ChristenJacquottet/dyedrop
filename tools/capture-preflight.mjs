import { existsSync, mkdirSync, mkdtempSync, realpathSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileSha256, parsePreflightArgs, prepareOutputDir, writeCaptureReview } from './capture-review.mjs';
import { localDockerEndpoint } from './docker-loopback.mjs';
import { run, watchDir } from './lib.mjs';

const { capture, out, reconstruct } = parsePreflightArgs(process.argv.slice(2));
const input = realpathSync(capture);
if (!statSync(input).isFile()) throw new Error('Capture must be a regular file');
const extension = extname(input).toLowerCase();
if (!['.mov', '.mp4'].includes(extension)) throw new Error('Choose an MP4 or MOV capture');
const containerInput = `/capture/input${extension}`;

const endpoint = localDockerEndpoint();
const dockerEnv = { ...process.env };
delete dockerEnv.DOCKER_CONTEXT;
delete dockerEnv.DOCKER_HOST;
const docker = (args, options) =>
  run('docker', ['--host', endpoint, ...args], { ...options, env: dockerEnv });
const tag = 'dyedrop-reconstruction:m1';
const image = docker(['image', 'inspect', '--format', '{{.Id}}', tag]);
const imageId = image.stdout.trim();
if (!image.ok || !/^sha256:[a-f0-9]{64}$/.test(imageId)) {
  throw new Error('Build the local reconstruction image with just m1-image before running preflight');
}

const modelsDir = join(watchDir(), 'models');
if (reconstruct) {
  for (const required of [
    join(modelsDir, 'sam2.1_hiera_large.pt'),
    join(modelsDir, 'torch/hub/checkpoints/alexnet-owt-7be5be79.pth'),
  ]) {
    if (!existsSync(required)) {
      throw new Error('Download reviewed M1 model checkpoints first with just m1-models');
    }
  }
}

const parent = join(watchDir(), 'm1');
mkdirSync(parent, { recursive: true });
const sourceHash = out ? fileSha256(input) : null;
const output = out ? prepareOutputDir(out, sourceHash) : mkdtempSync(join(parent, 'capture-preflight-'));
console.log(`Private capture output: ${output}\nWorker image: ${imageId}`);

function bind(source, target, readonly = false) {
  const field = `source=${source}`;
  return `type=bind,"${field.replaceAll('"', '""')}",target=${target}${readonly ? ',readonly' : ''}`;
}

const user = process.platform === 'win32' ? [] : ['--user', `${process.geteuid()}:${process.getegid()}`];
const resources = reconstruct
  ? ['--gpus', 'all', '--cpus', '16', '--memory', '24g', '--shm-size', '2g']
  : ['--cpus', '4', '--memory', '6g'];
const mounts = [
  '--mount',
  bind(input, containerInput, true),
  '--mount',
  bind(output, '/review'),
  ...(reconstruct ? ['--mount', bind(modelsDir, '/models', true)] : []),
];
const workerArgs = [
  'dyedrop-worker',
  'process',
  '--video',
  containerInput,
  '--profile',
  'draft',
  ...(reconstruct ? ['--models', '/models'] : ['--until', 'frames']),
  '--out',
  '/review',
];

const result = docker(
  [
    'run',
    '--rm',
    '--init',
    '--pull',
    'never',
    '--network',
    'none',
    ...resources,
    ...user,
    ...mounts,
    imageId,
    ...workerArgs,
  ],
  { stdio: 'inherit' },
);

const written = writeCaptureReview(output, input, { failed: !result.ok, exitCode: result.status });
if (!result.ok) {
  console.error('Capture run stopped. See the worker error above and failure.json when present.');
  if (written?.reviewPath) console.error(`Review diagnostics: ${written.reviewPath}`);
  process.exit(1);
}

const expectedStatus = reconstruct ? 'ready' : 'diagnostic_partial';
if (!written?.report || written.report.status !== expectedStatus) {
  throw new Error(`Expected worker status ${expectedStatus}`);
}
if (!reconstruct && !written.report.stages?.frames?.indices?.length) {
  throw new Error('Expected a partial run with selected frames');
}
console.log(`Open ${written.reviewPath}`);
if (!reconstruct) {
  console.log(
    `Reconstruct next: node tools/capture-preflight.mjs "${input}" --out "${output}" --reconstruct`,
  );
}
