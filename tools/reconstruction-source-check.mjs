import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { ROOT, run, watchDir } from './lib.mjs';

const directory = join(ROOT, 'services/worker/dyedrop_worker');
const local = {};
function visit(path) {
  for (const item of readdirSync(path, { withFileTypes: true })) {
    const file = join(path, item.name);
    if (item.isDirectory() && item.name !== '__pycache__') visit(file);
    if (item.isFile() && file.endsWith('.py'))
      local[relative(directory, file).replaceAll('\\', '/')] = createHash('sha256')
        .update(readFileSync(file))
        .digest('hex');
  }
}
visit(directory);
const result = run('docker', [
  'run',
  '--rm',
  '--network',
  'none',
  '--entrypoint',
  'python',
  'dyedrop-reconstruction:m1',
  '-c',
  'import pathlib,hashlib,json,dyedrop_worker; p=pathlib.Path(dyedrop_worker.__file__).parent; print(json.dumps({str(f.relative_to(p)):hashlib.sha256(f.read_bytes()).hexdigest() for f in p.rglob("*.py")}))',
]);
if (!result.ok) throw Error(result.stderr);
const baked = JSON.parse(result.stdout);
const drift = [...new Set([...Object.keys(local), ...Object.keys(baked)])].filter(
  (path) => local[path] !== baked[path],
);
writeFileSync(join(watchDir(), 'm1-source-check.json'), JSON.stringify({ local, baked, drift }, null, 2));
if (drift.length) throw Error(`Rebuild the M1 image; packaged source drift: ${drift.join(', ')}`);
console.log(`Baked reconstruction source matches (${Object.keys(local).length} Python modules)`);
