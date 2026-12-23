// Local-only M0 startup. Supabase CLI owns Auth/DB/Realtime; Compose owns app/storage.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { startSupabaseLoopback } from './docker-loopback.mjs';
import { localEnvFile, run } from './lib.mjs';

const ENV = 'infra/.env.local';
function composeArgs(envPath = ENV) {
  return ['compose', '--env-file', envPath, '-f', 'infra/docker-compose.yml'];
}
function execute(command, args, options = {}) {
  const result = run(command, args, { stdio: 'inherit', ...options });
  if (!result.ok) throw new Error(`${command} ${args.slice(0, 3).join(' ')} failed`);
  return result.stdout;
}
function dockerReady() {
  const result = run('docker', ['info', '--format', '{{.ServerVersion}}'], { timeout: 15000 });
  if (!result.ok)
    throw new Error(
      'Docker engine unavailable. Start Docker Desktop and resolve any local setup prompts, then retry.',
    );
}
function readEnv(envPath = ENV) {
  return Object.fromEntries(
    readFileSync(envPath, 'utf8')
      .split(/\r?\n/)
      .filter((l) => l && !l.startsWith('#'))
      .map((l) => {
        const index = l.indexOf('=');
        return [l.slice(0, index), l.slice(index + 1)];
      }),
  );
}
async function configure() {
  // Startup installs locked dependencies first, including in a clean checkout.
  const { default: pg } = await import('pg');
  const status = run('pnpm', ['exec', 'supabase', 'status', '--workdir', 'infra', '--output', 'json']);
  if (!status.ok) throw new Error('Cannot read local Supabase status');
  const values = JSON.parse(status.stdout);
  const sharedEnv = localEnvFile();
  const previous = existsSync(sharedEnv) ? readEnv(sharedEnv) : {};
  if (existsSync(ENV) && !readFileSync(ENV, 'utf8').startsWith('# Dyedrop generated local configuration')) {
    throw new Error(`${ENV} is user-owned; move it or use a clean checkout. It was preserved.`);
  }
  const workerPassword = previous.WORKER_PASSWORD || randomBytes(24).toString('hex');
  const webPassword = previous.WEB_PASSWORD || randomBytes(24).toString('hex');
  const db = new pg.Client({ connectionString: values.DB_URL, connectionTimeoutMillis: 5000 });
  await db.connect();
  try {
    await db.query(
      "DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='dyedrop_web') THEN CREATE ROLE dyedrop_web NOLOGIN BYPASSRLS; END IF; END $$; GRANT USAGE ON SCHEMA public TO dyedrop_web; GRANT SELECT ON public.jobs TO dyedrop_web;",
    );
    for (const [role, password] of [
      ['dyedrop_worker', workerPassword],
      ['dyedrop_web', webPassword],
    ]) {
      const sql = await db.query(
        "SELECT format('ALTER ROLE %I LOGIN PASSWORD %L', $1::text, $2::text) AS statement",
        [role, password],
      );
      await db.query(sql.rows[0].statement);
    }
  } finally {
    await db.end();
  }
  if (typeof values.ANON_KEY !== 'string' || !values.ANON_KEY)
    throw new Error('Supabase status did not include ANON_KEY');
  const local = {
    WORKER_PASSWORD: workerPassword,
    WEB_PASSWORD: webPassword,
    S3_ACCESS_KEY: previous.S3_ACCESS_KEY || randomBytes(12).toString('hex'),
    S3_SECRET_KEY: previous.S3_SECRET_KEY || randomBytes(24).toString('hex'),
    WORKER_DATABASE_URL: `postgresql://dyedrop_worker:${workerPassword}@supabase_db_dyedrop:5432/postgres`,
    WEB_DATABASE_URL: `postgresql://dyedrop_web:${webPassword}@supabase_db_dyedrop:5432/postgres`,
    SUPABASE_ANON_KEY: values.ANON_KEY,
  };
  writeFileSync(
    ENV,
    `# Dyedrop generated local configuration; never commit\n${Object.entries(local)
      .map(([k, v]) => `${k}=${v}`)
      .join('\n')}\n`,
    { mode: 0o600 },
  );
}

const command = process.argv[2] || 'up';
dockerReady();
if (command === 'up') {
  execute('node', ['tools/install.mjs']);
  if (!run('docker', ['network', 'inspect', 'dyedrop-local']).ok) {
    execute('docker', [
      'network',
      'create',
      '--opt',
      'com.docker.network.bridge.host_binding_ipv4=127.0.0.1',
      'dyedrop-local',
    ]);
  }
  const network = JSON.parse(run('docker', ['network', 'inspect', 'dyedrop-local']).stdout)[0];
  if (network.Options?.['com.docker.network.bridge.host_binding_ipv4'] !== '127.0.0.1') {
    throw new Error(
      'dyedrop-local network must have loopback host binding; preserve and inspect the existing network before retrying',
    );
  }
  await startSupabaseLoopback([
    'exec',
    'supabase',
    'start',
    '--workdir',
    'infra',
    '--network-id',
    'dyedrop-local',
    '--exclude',
    'storage-api,imgproxy,studio,edge-runtime,logflare,vector,supavisor',
  ]);
  execute('pnpm', ['exec', 'supabase', 'migration', 'up', '--workdir', 'infra']);
  await configure();
  execute('docker', [...composeArgs(), 'build']);
  execute('docker', [...composeArgs(), 'up', '-d', '--wait', 'minio']);
  execute('docker', [
    ...composeArgs(),
    'run',
    '--rm',
    '--no-deps',
    'worker',
    'dyedrop-worker',
    'init-storage',
  ]);
  execute('docker', [...composeArgs(), 'up', '-d', '--wait', '--wait-timeout', '180']);
  console.log('Local stack ready: http://127.0.0.1:3000 (health: /api/health)');
} else if (command === 'down') {
  const envPath = localEnvFile();
  if (existsSync(envPath)) execute('docker', [...composeArgs(envPath), 'down']);
  execute('pnpm', ['exec', 'supabase', 'stop', '--workdir', 'infra']);
  console.log('Containers stopped; database and object volumes preserved');
} else if (command === 'gpu' || command === 'gpu-diagnostic') {
  const envPath = localEnvFile();
  if (!existsSync(envPath)) throw new Error('Run make dev first');
  execute('docker', [
    ...composeArgs(envPath),
    '-f',
    'infra/docker-compose.gpu.yml',
    'run',
    '--rm',
    '--no-deps',
    'worker',
    'nvidia-smi',
  ]);
  if (command === 'gpu') {
    const result = run('docker', [
      ...composeArgs(envPath),
      '-f',
      'infra/docker-compose.gpu.yml',
      'run',
      '--rm',
      '--no-deps',
      'worker',
      'nvidia-smi',
      '--query-gpu=name',
      '--format=csv,noheader',
    ]);
    if (!result.ok || !result.stdout.trim()) {
      throw new Error(
        'A CUDA-capable NVIDIA GPU must be visible inside the worker container; check Docker GPU access',
      );
    }
  }
} else throw new Error(`Unknown dev command ${command}`);
