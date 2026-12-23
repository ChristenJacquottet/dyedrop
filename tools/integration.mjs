import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { verifyCreditConcurrency } from './credit-concurrency.mjs';
import { verifyDatabase } from './db-assertions.mjs';
import { findUv, localEnvFile, run } from './lib.mjs';

const status = run('pnpm', ['exec', 'supabase', 'status', '--workdir', 'infra', '--output', 'json'], {
  timeout: 15000,
});
if (!status.ok) throw new Error('Live Supabase unavailable; make dev must pass before this suite');
const info = JSON.parse(status.stdout);
const db = new pg.Client({ connectionString: info.DB_URL, connectionTimeoutMillis: 5000 });
await db.connect();
try {
  const membership =
    "SELECT set_option FROM pg_auth_members WHERE roleid='dyedrop_worker'::regrole AND member=(SELECT oid FROM pg_roles WHERE rolname=current_user)";
  const before = (await db.query(membership)).rows;
  await verifyDatabase(db);
  assert.deepEqual(
    (await db.query(membership)).rows,
    before,
    'SQL probes must roll back temporary role impersonation',
  );
} finally {
  await db.end();
}
await verifyCreditConcurrency(info.DB_URL);

const health = await fetch('http://127.0.0.1:3000/api/health', { signal: AbortSignal.timeout(15000) });
assert.equal(health.status, 200);
const ready = await health.json();
assert.equal(ready.ready, true);
assert.deepEqual(ready.checks, { database: true, auth: true, worker: true });
console.log('PASS live: web, migrated database, Auth, worker and storage report ready');

const settings = Object.fromEntries(
  readFileSync(localEnvFile(), 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.includes('=') && !l.startsWith('#'))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
);
const uv = findUv();
assert.ok(uv);
// Exercise the real Python driver, not only SQL adapted to the Node test client.
const queueDb = new pg.Client({ connectionString: info.DB_URL });
const queueWorkspace = randomUUID();
const queueProduct = randomUUID();
await queueDb.connect();
try {
  const outstanding = await queueDb.query(
    "SELECT count(*)::int AS n FROM public.jobs WHERE status IN ('queued','running')",
  );
  assert.equal(outstanding.rows[0].n, 0, 'Run live queue probes on an idle local stack');
  await queueDb.query("INSERT INTO public.workspaces(id,name) VALUES($1,'M0 queue probe')", [queueWorkspace]);
  await queueDb.query(
    "INSERT INTO public.products(id,workspace_id,name,category) VALUES($1,$2,'probe','other')",
    [queueProduct, queueWorkspace],
  );
  for (const [profile, priority] of [
    ['high', 100],
    ['draft', 1],
    ['draft', 1],
  ]) {
    await queueDb.query(
      "INSERT INTO public.jobs(product_id,type,queue,required_profile,priority,payload) VALUES($1,'process_capture','batch',$2::text::public.quality_profile,$3,jsonb_build_object('profile',$2::text,'video_key','fixture'))",
      [queueProduct, profile, priority],
    );
  }
  const native = run(
    uv,
    ['run', '--project', 'services/worker', '--locked', 'python', 'tools/queue-smoke.py'],
    {
      env: {
        ...process.env,
        DATABASE_URL: `postgresql://dyedrop_worker:${settings.WORKER_PASSWORD}@127.0.0.1:54322/postgres`,
      },
    },
  );
  process.stdout.write(native.stdout);
  if (!native.ok) throw new Error('Live Python claim/locking probe failed');
  const rows = (
    await queueDb.query('SELECT required_profile,status,attempts FROM public.jobs WHERE product_id=$1', [
      queueProduct,
    ])
  ).rows;
  assert.equal(
    rows.filter((r) => r.required_profile === 'high' && r.status === 'queued' && r.attempts === 0).length,
    1,
  );
  assert.equal(
    rows.filter((r) => r.required_profile === 'draft' && r.status === 'running' && r.attempts === 1).length,
    2,
  );
} finally {
  await queueDb.query('DELETE FROM public.workspaces WHERE id=$1', [queueWorkspace]);
  await queueDb.end();
}
const probe = run(
  uv,
  ['run', '--project', 'services/worker', '--locked', 'python', 'tools/storage-smoke.py'],
  {
    env: {
      ...process.env,
      S3_ENDPOINT_URL: 'http://127.0.0.1:9000',
      AWS_ACCESS_KEY_ID: settings.S3_ACCESS_KEY,
      AWS_SECRET_ACCESS_KEY: settings.S3_SECRET_KEY,
    },
  },
);
process.stdout.write(probe.stdout);
if (!probe.ok) throw new Error('Live storage round-trip failed');

// Persist a sentinel through the regular DB connection, then read from a fresh connection.
const id = randomUUID();
const writer = new pg.Client({ connectionString: info.DB_URL });
await writer.connect();
try {
  await writer.query("INSERT INTO public.workspaces(id,name) VALUES($1,'M0 persistence probe')", [id]);
} finally {
  await writer.end();
}
const reader = new pg.Client({ connectionString: info.DB_URL });
await reader.connect();
try {
  assert.equal(
    (await reader.query('SELECT name FROM public.workspaces WHERE id=$1', [id])).rows[0].name,
    'M0 persistence probe',
  );
  await reader.query('DELETE FROM public.workspaces WHERE id=$1', [id]);
} finally {
  await reader.end();
}
console.log('PASS live: committed database sentinel survives reconnect');

const containers = run('docker', ['ps', '--format', '{{.ID}}']);
assert.equal(containers.ok, true);
let inspected = 0;
for (const id of containers.stdout.trim().split(/\r?\n/).filter(Boolean)) {
  const details = JSON.parse(run('docker', ['inspect', id]).stdout)[0];
  if (
    details.Config.Labels?.['com.docker.compose.project'] !== 'dyedrop' &&
    !details.Name?.startsWith('/supabase_')
  )
    continue;
  if (!details.NetworkSettings.Networks?.['dyedrop-local']) continue;
  for (const bindings of Object.values(details.NetworkSettings.Ports || {}))
    for (const binding of bindings || [])
      assert.ok(['127.0.0.1', '::1'].includes(binding.HostIp), `Non-loopback binding on ${details.Name}`);
  inspected++;
}
assert.ok(inspected >= 3);
console.log(`PASS live: ${inspected} project containers expose only loopback ports`);
