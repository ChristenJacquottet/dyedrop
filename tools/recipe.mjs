// just and make share these Node entry points; no platform-specific shell recipes.
import { spawnSync } from 'node:child_process';
import { findUv, ROOT } from './lib.mjs';

const recipe = process.argv.at(-1);
const uv = findUv();
const commands = {
  check: ['node', ['tools/check.mjs']],
  codegen: ['node', ['tools/codegen.mjs']],
  'parity-fixture': [
    uv,
    ['run', '--project', 'services/worker', '--locked', 'dyedrop-worker', 'parity-fixture'],
  ],
  dev: ['node', ['tools/dev.mjs', 'up']],
  down: ['node', ['tools/dev.mjs', 'down']],
  integration: ['node', ['tools/integration.mjs']],
  'db-fixture': ['node', ['tools/db-fixture.mjs']],
  gpu: ['node', ['tools/dev.mjs', 'gpu']],
  'm1-image': ['node', ['tools/reconstruction.mjs', 'image']],
  'm1-doctor': ['node', ['tools/reconstruction.mjs', 'doctor']],
  'm1-models': ['node', ['tools/reconstruction.mjs', 'models']],
  'm1-licenses': ['node', ['tools/reconstruction-licenses.mjs']],
  'm1-video-check': ['node', ['tools/reconstruction.mjs', 'video-check']],
  'm1-quality': [
    'node',
    [
      'tools/reconstruction.mjs',
      'quality-check',
      '/runs/acceptance-review/shoe',
      '/runs/acceptance-review/bottle',
      '/runs/calibration-review/glossy-bottle',
    ],
  ],
  browser: ['node', ['tools/browser-smoke.mjs']],
  watch: ['node', ['tools/watch/server.mjs']],
  install: ['node', ['tools/install.mjs']],
  hooks: ['git', ['config', 'core.hooksPath', '.githooks']],
};
if (recipe === 'help') {
  console.log(`Recipes: ${Object.keys(commands).join(', ')}`);
} else if (recipe && commands[recipe]) {
  const [command, args] = commands[recipe];
  if (!command) throw new Error('uv is required');
  const result = spawnSync(command, args, { cwd: ROOT, stdio: 'inherit' });
  process.exit(result.status ?? 1);
} else {
  throw new Error(`Unknown recipe: ${recipe}`);
}
