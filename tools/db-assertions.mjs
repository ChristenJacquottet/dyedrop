// The same assertions run against PostgreSQL in the live stack and the labeled CPU fixture.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { findUv, run } from './lib.mjs';

export async function verifyDatabase(db, { fixture = false } = {}) {
  let passed = 0;
  async function check(name, callback) {
    await callback();
    passed++;
    console.log(`PASS SQL: ${name}`);
  }
  const w1 = randomUUID(),
    w2 = randomUUID(),
    u1 = randomUUID(),
    u2 = randomUUID();
  const p1 = randomUUID(),
    p2 = randomUUID();
  await db.query('BEGIN');
  try {
    // Supabase's local postgres role can administer roles but defaults to SET FALSE.
    // Permit impersonation only inside this rollback-only test transaction.
    if (!fixture) await db.query('GRANT dyedrop_worker TO CURRENT_USER WITH SET TRUE');
    await db.query('INSERT INTO auth.users(id) VALUES ($1),($2)', [u1, u2]);
    await db.query(
      "INSERT INTO public.workspaces(id,name) VALUES ($1,'SQL fixture one'),($2,'SQL fixture two')",
      [w1, w2],
    );
    await db.query(
      "INSERT INTO public.memberships(workspace_id,user_id,role) VALUES ($1,$2,'owner'),($3,$4,'owner')",
      [w1, u1, w2, u2],
    );
    await db.query(
      "INSERT INTO public.products(id,workspace_id,name,category) VALUES ($1,$2,'one','footwear'),($3,$4,'two','bag')",
      [p1, w1, p2, w2],
    );
    await check('RLS enabled on all 16 domain tables', async () => {
      const r = await db.query(
        "SELECT count(*)::int AS count FROM pg_tables WHERE schemaname='public' AND tablename IN ('workspaces','memberships','profiles','products','assets','parts','colorways','renders','drops','drop_events','poll_votes','jobs','credit_lots','usage_ledger','subscriptions','reports') AND rowsecurity",
      );
      assert.equal(r.rows[0].count, 16);
    });
    await check('workspace member can only read own product', async () => {
      await db.query('SET LOCAL ROLE authenticated');
      await db.query("SELECT set_config('request.jwt.claim.sub',$1,true)", [u1]);
      const r = await db.query('SELECT id FROM public.products');
      assert.deepEqual(
        r.rows.map((x) => x.id),
        [p1],
      );
      await db.query('RESET ROLE');
    });
    async function denied(sql, params = [], expectedCode = '42501') {
      await db.query('SAVEPOINT denial');
      let code;
      try {
        await db.query(sql, params);
      } catch (e) {
        code = e.code;
      }
      await db.query('ROLLBACK TO SAVEPOINT denial');
      assert.equal(code, expectedCode);
    }
    await check('members cannot change plans or grant credits', async () => {
      await db.query('SET LOCAL ROLE authenticated');
      await denied("UPDATE public.workspaces SET plan='studio' WHERE id=$1", [w1]);
      await denied("SELECT public.grant_credits($1,'purchase',10,null,'forbidden')", [w1]);
      await db.query('RESET ROLE');
    });
    await check('worker has no membership or billing access', async () => {
      await db.query('SET LOCAL ROLE dyedrop_worker');
      await denied('SELECT * FROM public.memberships');
      await denied('SELECT * FROM public.credit_lots');
      await db.query('RESET ROLE');
    });
    await check('worker cannot move ownership, enqueue, publish or delete tenant data', async () => {
      await db.query('SET LOCAL ROLE dyedrop_worker');
      await denied('UPDATE public.products SET workspace_id=$1 WHERE id=$2', [w2, p1]);
      await denied('DELETE FROM public.products');
      await denied('DELETE FROM public.jobs');
      await denied("UPDATE public.drops SET visibility='public'");
      await denied(
        "INSERT INTO public.jobs(product_id,type,queue,required_profile,payload) VALUES($1,'process_capture','batch','draft','{\"profile\":\"draft\"}')",
        [p1],
      );
      await denied('SELECT public.refund_capture_credit($1)', [randomUUID()]);
      await db.query('UPDATE public.products SET scene_meta=\'{"probe":true}\' WHERE id=$1', [p1]);
      await db.query('RESET ROLE');
    });
    await check('anonymous listing excludes unlisted, private and unpublished Drops', async () => {
      for (const [visibility, published] of [
        ['public', true],
        ['unlisted', true],
        ['private', true],
        ['public', false],
      ]) {
        const product = randomUUID();
        await db.query(
          "INSERT INTO public.products(id,workspace_id,name,category) VALUES($1,$2,'visibility probe','other')",
          [product, w1],
        );
        await db.query(
          "INSERT INTO public.drops(product_id,slug,title,colorway_ids,visibility,published_at) VALUES($1,$2,'probe','{}',$3,CASE WHEN $4 THEN now() END)",
          [product, randomUUID(), visibility, published],
        );
      }
      await db.query('SET LOCAL ROLE anon');
      assert.deepEqual((await db.query('SELECT visibility FROM public.drops')).rows, [
        { visibility: 'public' },
      ]);
      await db.query('RESET ROLE');
    });
    await check('new migration-owned tables, sequences and functions default to closed access', async () => {
      for (const sql of [
        'CREATE TABLE public.closed_probe(id int)',
        'CREATE SEQUENCE public.closed_sequence',
        'CREATE FUNCTION public.closed_function() RETURNS int LANGUAGE sql AS $$ SELECT 1 $$',
      ])
        await db.query(sql);
      for (const role of ['anon', 'authenticated', 'service_role']) {
        const row = (
          await db.query(
            "SELECT has_table_privilege($1,'public.closed_probe','SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AS t, has_sequence_privilege($1,'public.closed_sequence','USAGE,SELECT,UPDATE') AS s, has_function_privilege($1,'public.closed_function()','EXECUTE') AS f",
            [role],
          )
        ).rows[0];
        assert.deepEqual(row, { t: false, s: false, f: false });
      }
    });
    await check('browser table and column grants stay within the explicit allowlist', async () => {
      const readable = new Set([
        'workspaces',
        'memberships',
        'profiles',
        'products',
        'assets',
        'parts',
        'colorways',
        'renders',
        'drops',
        'jobs',
        'credit_lots',
        'usage_ledger',
        'subscriptions',
      ]);
      const grants = (
        await db.query(
          "SELECT table_name,grantee,privilege_type,column_name FROM information_schema.role_column_grants WHERE table_schema='public' AND grantee IN ('anon','authenticated')",
        )
      ).rows;
      for (const grant of grants) {
        const allowed =
          grant.grantee === 'anon'
            ? grant.table_name === 'drops' && grant.privilege_type === 'SELECT'
            : (readable.has(grant.table_name) && grant.privilege_type === 'SELECT') ||
              (grant.table_name === 'profiles' &&
                grant.column_name === 'display_name' &&
                grant.privilege_type === 'UPDATE');
        assert.equal(allowed, true, JSON.stringify(grant));
      }
      const tableGrants = (
        await db.query(
          "SELECT table_name,grantee,privilege_type FROM information_schema.role_table_grants WHERE table_schema='public' AND grantee IN ('anon','authenticated')",
        )
      ).rows;
      for (const grant of tableGrants) assert.equal(grant.privilege_type, 'SELECT', JSON.stringify(grant));
    });
    await check('service role cannot bypass the credit functions or truncate accounting', async () => {
      await db.query('SET LOCAL ROLE service_role');
      for (const table of ['credit_lots', 'usage_ledger']) {
        for (const operation of [
          `DELETE FROM public.${table}`,
          `TRUNCATE public.${table}`,
          `UPDATE public.${table} SET created_at=now()`,
        ])
          await denied(operation);
      }
      assert.equal(
        (
          await db.query(
            "SELECT has_table_privilege('service_role','public.credit_lots','INSERT') OR has_table_privilege('service_role','public.usage_ledger','INSERT') AS allowed",
          )
        ).rows[0].allowed,
        false,
      );
      await db.query('SAVEPOINT service_grant');
      await db.query("SELECT public.grant_credits($1,'purchase',1,null,$2)", [w1, `service-probe:${w1}`]);
      assert.equal(Number((await db.query('SELECT public.available_credits($1) AS n', [w1])).rows[0].n), 1);
      await db.query('ROLLBACK TO SAVEPOINT service_grant');
      await db.query('RESET ROLE');
    });
    const job = async (profile = 'draft', priority = 0) => {
      const id = randomUUID();
      await db.query(
        "INSERT INTO public.jobs(id,product_id,type,queue,required_profile,payload,priority) VALUES($1,$2,'process_capture','batch',$3::text::public.quality_profile,jsonb_build_object('profile',$3::text,'video_key','fixture'),$4)",
        [id, p1, profile, priority],
      );
      return id;
    };
    const capture = await job();
    let monthly, purchase;
    await check('monthly and purchased grants replay without duplication', async () => {
      const args = [w1, 'monthly', 1, '2099-01-01T00:00:00Z', `period:${w1}`];
      monthly = (await db.query('SELECT public.grant_credits($1,$2,$3,$4,$5) AS id', args)).rows[0].id;
      assert.equal(
        (await db.query('SELECT public.grant_credits($1,$2,$3,$4,$5) AS id', args)).rows[0].id,
        monthly,
      );
      purchase = (
        await db.query("SELECT public.grant_credits($1,'purchase',2,null,$2) AS id", [w1, `purchase:${w1}`])
      ).rows[0].id;
      assert.equal(Number((await db.query('SELECT public.available_credits($1) AS n', [w1])).rows[0].n), 3);
    });
    await check('monthly credits spend first, debit retry is idempotent', async () => {
      for (let i = 0; i < 2; i++)
        assert.equal(
          (await db.query('SELECT public.debit_capture_credit($1) AS id', [capture])).rows[0].id,
          monthly,
        );
      assert.equal(Number((await db.query('SELECT public.available_credits($1) AS n', [w1])).rows[0].n), 2);
    });
    await check('reserved refund keys and unknown ledger reasons are rejected', async () => {
      await denied(
        "SELECT public.grant_credits($1,'purchase',1,null,$2)",
        [w1, `refund:${capture}`],
        'P0001',
      );
      await denied(
        "INSERT INTO public.usage_ledger(workspace_id,lot_id,delta,reason,idempotency_key) VALUES($1,$2,1,'typo',$3)",
        [w1, purchase, randomUUID()],
        '23514',
      );
    });
    await check('refund after monthly expiry creates one non-expiring replacement', async () => {
      // Simulated clock advance in the fixture; runtime functions still use real now().
      await db.query("UPDATE public.credit_lots SET expires_at=now()-interval '1 day' WHERE id=$1", [
        monthly,
      ]);
      const first = (await db.query('SELECT public.refund_capture_credit($1) AS id', [capture])).rows[0].id;
      const second = (await db.query('SELECT public.refund_capture_credit($1) AS id', [capture])).rows[0].id;
      assert.equal(first, second);
      assert.notEqual(first, monthly);
      const row = (
        await db.query('SELECT kind,source_lot_id,expires_at,remaining FROM public.credit_lots WHERE id=$1', [
          first,
        ])
      ).rows[0];
      assert.deepEqual(row, { kind: 'refund', source_lot_id: monthly, expires_at: null, remaining: 1 });
    });
    await check('a refunded job cannot be debited again', async () => {
      await denied('SELECT public.debit_capture_credit($1)', [capture], 'P0001');
      assert.equal(Number((await db.query('SELECT available_credits($1) AS n', [w1])).rows[0].n), 3);
    });
    await check('expired monthly lots are unavailable and purchases survive refunds', async () => {
      await db.query("SELECT public.grant_credits($1,'monthly',99,'2000-01-01',$2)", [w1, `expired:${w1}`]);
      const second = await job();
      const spent = (await db.query('SELECT public.debit_capture_credit($1) AS id', [second])).rows[0].id;
      assert.notEqual(spent, monthly);
      assert.equal(
        (await db.query('SELECT public.refund_capture_credit($1) AS id', [second])).rows[0].id,
        spent,
      );
      assert.ok(
        (await db.query('SELECT remaining FROM public.credit_lots WHERE id=$1', [purchase])).rows[0]
          .remaining > 0,
      );
      assert.equal(Number((await db.query('SELECT public.available_credits($1) AS n', [w1])).rows[0].n), 3);
    });
    await check('insufficient credit raises and leaves no debit', async () => {
      const other = randomUUID();
      await db.query(
        "INSERT INTO public.jobs(id,product_id,type,queue,required_profile,payload) VALUES($1,$2,'process_capture','batch','draft','{\"profile\":\"draft\"}')",
        [other, p2],
      );
      await db.query('SAVEPOINT empty_credit');
      let failed = false;
      try {
        await db.query('SELECT public.debit_capture_credit($1)', [other]);
      } catch {
        failed = true;
      }
      await db.query('ROLLBACK TO SAVEPOINT empty_credit');
      assert.equal(failed, true);
      assert.equal(
        (await db.query('SELECT count(*)::int AS n FROM public.usage_ledger WHERE job_id=$1', [other]))
          .rows[0].n,
        0,
      );
    });
    await check('claim skips incompatible profiles and refunded higher-priority jobs', async () => {
      await db.query("UPDATE public.jobs SET status='succeeded' WHERE product_id IN ($1,$2)", [p1, p2]);
      await db.query("UPDATE public.jobs SET status='queued', priority=1000 WHERE id=$1", [capture]);
      await job('high', 100);
      const draft = await job('draft', 1);
      const uv = findUv();
      assert.ok(uv);
      const source = run(uv, [
        'run',
        '--project',
        'services/worker',
        '--locked',
        'python',
        '-c',
        'from dyedrop_worker.db import CLAIM_SQL; print(CLAIM_SQL)',
      ]);
      assert.equal(source.ok, true);
      let parameter = 0;
      const query = source.stdout.replace(/%s/g, () => `$${++parameter}`);
      await db.query('SET LOCAL ROLE dyedrop_worker');
      const result = await db.query(query, ['fixture-worker', '{batch}', '{draft}']);
      await db.query('RESET ROLE');
      assert.equal(result.rows[0].id, draft);
      const row = (await db.query('SELECT status,attempts,locked_by FROM public.jobs WHERE id=$1', [draft]))
        .rows[0];
      assert.deepEqual(row, { status: 'running', attempts: 1, locked_by: 'fixture-worker' });
    });
    await check('job updates maintain their timestamp', async () => {
      const before = (await db.query('SELECT updated_at::text AS t FROM public.jobs WHERE id=$1', [capture]))
        .rows[0].t;
      await db.query('SET LOCAL ROLE dyedrop_worker');
      await db.query('UPDATE public.jobs SET progress=0.2 WHERE id=$1', [capture]);
      await db.query('RESET ROLE');
      assert.equal(
        (
          await db.query('SELECT updated_at > $1::timestamptz AS advanced FROM public.jobs WHERE id=$2', [
            before,
            capture,
          ])
        ).rows[0].advanced,
        true,
      );
    });
    await check('capture payload cannot disagree with required profile', async () => {
      await db.query('SAVEPOINT invalid_profile');
      let code;
      try {
        await db.query(
          "INSERT INTO public.jobs(product_id,type,queue,required_profile,payload) VALUES($1,'process_capture','batch','draft','{\"profile\":\"high\"}')",
          [p1],
        );
      } catch (e) {
        code = e.code;
      }
      await db.query('ROLLBACK TO SAVEPOINT invalid_profile');
      assert.equal(code, '23514');
    });
    await check('vote replacement remains a single row across dates', async () => {
      const a = randomUUID(),
        b = randomUUID(),
        drop = randomUUID();
      await db.query(
        "INSERT INTO public.colorways(id,product_id,name,spec,swatch_hex) VALUES($1,$3,'A','{}','#123456'),($2,$3,'B','{}','#abcdef')",
        [a, b, p1],
      );
      await db.query(
        "INSERT INTO public.drops(id,product_id,slug,title,poll_enabled,colorway_ids,published_at) VALUES($1,$2,$3,'Poll',true,$4,now())",
        [drop, p1, randomUUID(), [a, b]],
      );
      await db.query(
        "INSERT INTO public.poll_votes(drop_id,product_id,colorway_id,voter_hash,created_at) VALUES($1,$2,$3,'stable-per-drop-browser-identity','2000-01-01')",
        [drop, p1, a],
      );
      await db.query(
        "INSERT INTO public.poll_votes(drop_id,product_id,colorway_id,voter_hash) VALUES($1,$2,$3,'stable-per-drop-browser-identity') ON CONFLICT(drop_id,voter_hash) DO UPDATE SET colorway_id=excluded.colorway_id",
        [drop, p1, b],
      );
      const r = await db.query('SELECT colorway_id FROM public.poll_votes WHERE drop_id=$1', [drop]);
      assert.deepEqual(r.rows, [{ colorway_id: b }]);
    });
    // Live assertions leave no fixture users/data. The persistent fixture uses a separate sentinel below.
    await db.query('ROLLBACK');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
  console.log(
    `${passed} SQL assertions passed (${fixture ? 'CPU PostgreSQL fixture with mocked Auth' : 'live Supabase PostgreSQL'})`,
  );
  return passed;
}
