// Opt-in persistence probe. Run seed, make down, make dev, then verify.
// Uses only its own UUID-tagged database row/object; never removes volumes.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { findUv, run, watchDir } from './lib.mjs';

const mode = process.argv[2];
assert.ok(['seed', 'verify'].includes(mode), 'Use seed or verify');
mkdirSync(watchDir(), { recursive: true });
const state = join(watchDir(), 'restart-probe.json');
const id = existsSync(state) ? JSON.parse(readFileSync(state, 'utf8')).id : randomUUID();
if (mode === 'verify') assert.ok(existsSync(state), 'Seed the probe first');
assert.match(id, /^[a-f0-9-]{36}$/);
const settings = Object.fromEntries(
  readFileSync('infra/.env.local', 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.includes('=') && !line.startsWith('#'))
    .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
);
const status = run('pnpm', ['exec', 'supabase', 'status', '--workdir', 'infra', '--output', 'json']);
assert.ok(status.ok, 'Start the local stack first');
const db = new pg.Client({
  connectionString: JSON.parse(status.stdout).DB_URL,
  connectionTimeoutMillis: 5000,
});
await db.connect();
try {
  if (mode === 'seed') {
    // Retain the recovery ID even if an external service fails partway through.
    writeFileSync(state, JSON.stringify({ id }));
    await db.query(
      "INSERT INTO public.workspaces(id,name) VALUES($1,'M0 restart proof') ON CONFLICT(id) DO NOTHING",
      [id],
    );
  }
  assert.equal(
    (await db.query('SELECT name FROM public.workspaces WHERE id=$1', [id])).rows[0]?.name,
    'M0 restart proof',
  );
  const result = run(
    findUv(),
    [
      'run',
      '--project',
      'services/worker',
      '--locked',
      'python',
      '-c',
      `import os,boto3
c=boto3.client('s3',endpoint_url='http://127.0.0.1:9000',region_name='us-east-1')
k='m0-probes/restart-'+os.environ['PROBE_ID']
if os.environ['PROBE_MODE']=='seed': c.put_object(Bucket='dyedrop-private',Key=k,Body=b'restart-proof')
else:
 assert c.get_object(Bucket='dyedrop-private',Key=k)['Body'].read()==b'restart-proof'
 c.delete_object(Bucket='dyedrop-private',Key=k)
`,
    ],
    {
      env: {
        ...process.env,
        AWS_ACCESS_KEY_ID: settings.S3_ACCESS_KEY,
        AWS_SECRET_ACCESS_KEY: settings.S3_SECRET_KEY,
        PROBE_ID: id,
        PROBE_MODE: mode,
      },
    },
  );
  assert.ok(result.ok, result.stderr);
  if (mode === 'verify') {
    await db.query('DELETE FROM public.workspaces WHERE id=$1', [id]);
    unlinkSync(state);
  }
  console.log(`PASS restart: ${mode} database row and private object`);
} finally {
  await db.end();
}
