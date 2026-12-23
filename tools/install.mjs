import { findUv, run } from './lib.mjs';

for (const [command, args] of [
  ['pnpm', ['install', '--frozen-lockfile']],
  [findUv(), ['sync', '--project', 'services/worker', '--locked']],
]) {
  if (!command) throw new Error('Install uv first');
  const result = run(command, args, { stdio: 'inherit' });
  if (!result.ok) process.exit(1);
}
