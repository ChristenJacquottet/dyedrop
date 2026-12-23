// Separate live-only probe: real PostgreSQL locks, never the single-client fixture.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import pg from 'pg';

export async function verifyCreditConcurrency(connectionString) {
  const admin = new pg.Client({ connectionString });
  const left = new pg.Client({ connectionString });
  const right = new pg.Client({ connectionString });
  const workspace = randomUUID(),
    product = randomUUID();
  const jobs = [randomUUID(), randomUUID()];
  await Promise.all([admin.connect(), left.connect(), right.connect()]);
  try {
    await admin.query("INSERT INTO public.workspaces(id,name) VALUES($1,'credit concurrency probe')", [
      workspace,
    ]);
    await admin.query(
      "INSERT INTO public.products(id,workspace_id,name,category) VALUES($1,$2,'probe','other')",
      [product, workspace],
    );
    for (const id of jobs)
      await admin.query(
        "INSERT INTO public.jobs(id,product_id,type,queue,required_profile,payload) VALUES($1,$2,'process_capture','batch','draft','{\"profile\":\"draft\"}')",
        [id, product],
      );
    await admin.query("SELECT public.grant_credits($1,'purchase',1,null,$2)", [
      workspace,
      `concurrency:${workspace}`,
    ]);
    const leftPid = (await left.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
    const rightPid = (await right.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
    async function overlap(sql, argsLeft, argsRight) {
      await left.query('BEGIN');
      await right.query('BEGIN');
      await left.query('SET LOCAL ROLE service_role');
      await right.query('SET LOCAL ROLE service_role');
      const first = await left.query(sql, argsLeft);
      // Catch immediately so an expected SQL error never becomes an unhandled rejection.
      const pending = right.query(sql, argsRight).then(
        (result) => ({ result }),
        (error) => ({ error }),
      );
      try {
        let blocked = false;
        for (let i = 0; i < 100; i++) {
          blocked = (
            await admin.query('SELECT $1::int = ANY(pg_blocking_pids($2)) AS blocked', [leftPid, rightPid])
          ).rows[0].blocked;
          if (blocked) break;
          await setTimeout(10);
        }
        assert.equal(blocked, true, 'Second credit mutation must wait for the workspace lock');
        await left.query('COMMIT');
        const second = await pending;
        await right.query(second.error ? 'ROLLBACK' : 'COMMIT');
        return { first, second };
      } finally {
        await left.query('ROLLBACK');
        await pending;
        await right.query('ROLLBACK');
      }
    }
    const debit = await overlap('SELECT public.debit_capture_credit($1) AS lot', [jobs[0]], [jobs[1]]);
    assert.equal(debit.second.error?.code, 'P0001');
    assert.match(debit.second.error.message, /insufficient credits/);
    assert.equal(Number((await admin.query('SELECT available_credits($1) AS n', [workspace])).rows[0].n), 0);
    console.log('PASS live: overlapping service-role debits serialize and cannot overdraw');
    const refund = await overlap('SELECT public.refund_capture_credit($1) AS lot', [jobs[0]], [jobs[0]]);
    assert.equal(refund.second.error, undefined);
    assert.equal(refund.first.rows[0].lot, refund.second.result.rows[0].lot);
    assert.equal(
      (
        await admin.query(
          "SELECT count(*)::int AS n FROM public.usage_ledger WHERE workspace_id=$1 AND reason='refund'",
          [workspace],
        )
      ).rows[0].n,
      1,
    );
    assert.equal(Number((await admin.query('SELECT available_credits($1) AS n', [workspace])).rows[0].n), 1);
    console.log('PASS live: overlapping refunds restore exactly one credit');
  } finally {
    await Promise.all([left.end(), right.end()]);
    await admin.query('DELETE FROM public.workspaces WHERE id=$1', [workspace]);
    await admin.end();
  }
}
