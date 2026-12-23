import { Pool } from 'pg';

export const dynamic = 'force-dynamic';
const pool = new Pool({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 3000, max: 2 });

export async function GET() {
  const checks = { database: false, auth: false, worker: false };
  await Promise.all([
    pool
      .query('select count(*) from public.jobs where false')
      .then(() => {
        checks.database = true;
      })
      .catch(() => {}),
    fetch(`${process.env.SUPABASE_INTERNAL_URL}/auth/v1/health`, {
      headers: { apikey: process.env.SUPABASE_ANON_KEY ?? '' },
      signal: AbortSignal.timeout(5000),
    })
      .then((r) => {
        checks.auth = r.ok;
      })
      .catch(() => {}),
    fetch(`${process.env.WORKER_URL}/ready`, { signal: AbortSignal.timeout(10000) })
      .then((r) => {
        checks.worker = r.ok;
      })
      .catch(() => {}),
  ]);
  const ready = Object.values(checks).every(Boolean);
  return Response.json({ ready, checks, milestone: 'M0' }, { status: ready ? 200 : 503 });
}
