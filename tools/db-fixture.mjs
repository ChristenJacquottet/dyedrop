import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { verifyDatabase } from './db-assertions.mjs';
import { watchDir } from './lib.mjs';

const root = resolve(watchDir());
mkdirSync(root, { recursive: true });
const directory = join(root, `sql-fixture-${randomUUID()}`);
function cleanup() {
  if (dirname(directory) !== root || !/^sql-fixture-[a-f0-9-]{36}$/.test(basename(directory)))
    throw new Error('Refusing cleanup outside the owned fixture directory');
  rmSync(directory, { recursive: true, force: true });
}
let db = await PGlite.create(directory);
try {
  await db.exec(`CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY);
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    GRANT USAGE ON SCHEMA auth TO authenticated;
    GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated;
    CREATE PUBLICATION supabase_realtime;`);
  const migrations = 'infra/supabase/migrations';
  for (const file of readdirSync(migrations)
    .filter((name) => name.endsWith('.sql'))
    .sort())
    await db.exec(readFileSync(join(migrations, file), 'utf8'));
  await verifyDatabase(db, { fixture: true });
  const id = randomUUID();
  await db.query("INSERT INTO public.workspaces(id,name) VALUES($1,'persistence sentinel')", [id]);
  await db.close();
  db = await PGlite.create(directory);
  assert.equal(
    (await db.query('SELECT name FROM public.workspaces WHERE id=$1', [id])).rows[0].name,
    'persistence sentinel',
  );
  console.log('PASS SQL: data persists after close and reopen');
  console.log('This fixture does not pass Docker/Supabase startup or remote CI acceptance.');
} finally {
  try {
    await db.close();
  } finally {
    cleanup();
  }
}
