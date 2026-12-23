import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { findUv, run, watchDir } from './lib.mjs';

const uv = findUv();
if (!uv) throw new Error('uv is required');
const checks = [
  ['format and lint (TS/JS/JSON)', 'pnpm', ['exec', 'biome', 'check', '.']],
  [
    'Python lint',
    uv,
    ['run', '--project', 'services/worker', '--locked', 'ruff', 'check', 'services/worker', 'tools', 'bench'],
  ],
  [
    'Python format',
    uv,
    [
      'run',
      '--project',
      'services/worker',
      '--locked',
      'ruff',
      'format',
      '--check',
      'services/worker',
      'tools',
      'bench',
    ],
  ],
  ['TypeScript types', 'pnpm', ['-r', 'typecheck']],
  [
    'Python types',
    uv,
    [
      'run',
      '--project',
      'services/worker',
      '--locked',
      'mypy',
      '--config-file',
      'services/worker/pyproject.toml',
      'services/worker/dyedrop_worker',
    ],
  ],
  ['schema freshness', 'node', ['tools/codegen.mjs', '--check']],
  [
    'infrastructure config',
    uv,
    ['run', '--project', 'services/worker', '--locked', 'python', 'tools/config-check.py'],
  ],
  ['TypeScript tests', 'pnpm', ['-r', 'test']],
  [
    'Python tests and fixture freshness',
    uv,
    [
      'run',
      '--project',
      'services/worker',
      '--locked',
      'pytest',
      '-c',
      'services/worker/pyproject.toml',
      'services/worker/tests',
    ],
  ],
  [
    'tool guard regressions',
    'node',
    [
      '--test',
      'tools/test/guards.test.mjs',
      'tools/test/docker-loopback.test.mjs',
      'tools/test/capture-preflight.test.mjs',
    ],
  ],
  ['SQL contract fixture (mocked Auth)', 'node', ['tools/db-fixture.mjs']],
  ['repository guard', 'node', ['tools/guard.mjs']],
  ['dependency licenses', 'node', ['tools/licenses.mjs']],
];
const results = [];
for (const [name, command, args] of checks) {
  const started = performance.now();
  console.log(`\n${name}`);
  const result = run(command, args);
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  results.push({ name, ok: result.ok, seconds: Number(((performance.now() - started) / 1000).toFixed(3)) });
}
const record = { ts: new Date().toISOString(), ok: results.every((r) => r.ok), results };
mkdirSync(watchDir(), { recursive: true });
writeFileSync(join(watchDir(), 'check.json'), `${JSON.stringify(record, null, 2)}\n`);
console.table(results);
process.exit(record.ok ? 0 : 1);
