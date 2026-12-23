create type plan_tier as enum ('free', 'creator', 'studio');
create type product_status as enum ('draft', 'uploading', 'queued', 'processing', 'ready', 'failed');
create type quality_profile as enum ('draft', 'standard', 'high');
create type job_type as enum ('process_capture', 'segment_part', 'render', 'publish');
create type job_status as enum ('queued', 'running', 'succeeded', 'failed', 'canceled');
create type drop_visibility as enum ('public', 'unlisted', 'private');

create table workspaces (
  created_at timestamptz not null default now(),
  id uuid primary key default gen_random_uuid(),
  name text not null,
  plan plan_tier not null default 'free',
  stripe_customer_id text unique
);

create table memberships (
  created_at timestamptz not null default now(),
  workspace_id uuid references workspaces on delete cascade,
  user_id uuid references auth.users on delete cascade,
  role text not null check (role in ('owner', 'member')),
  primary key (workspace_id, user_id)
);

create table profiles (
  created_at timestamptz not null default now(),
  user_id uuid primary key references auth.users on delete cascade,
  display_name text,
  is_admin boolean not null default false,
  ref_source text            -- e.g. 'drop:<slug>' or 'wm' (watermark), for K-factor
);

create table products (
  created_at timestamptz not null default now(),
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces on delete cascade,
  name text not null,
  category text not null,
  status product_status not null default 'draft',
  profile quality_profile not null default 'standard',
  source_video_key text,
  scene_meta jsonb not null default '{}',   -- normalization transform (§10.2.5), bounds,
                                            -- splat counts, quality metrics, capture report
  error_code text,
  error_detail text,
  deleted_at timestamptz
);

create table assets (
  created_at timestamptz not null default now(),
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references products on delete cascade,
  kind text not null,        -- source_video | splat_ply | splat_web | splat_web_lite | part_labels
                             -- | thumbnail | render_video | render_still | render_zip
  bucket text not null check (bucket in ('private', 'public')),
  key text not null,
  bytes bigint,
  meta jsonb not null default '{}'
);

create table parts (
  created_at timestamptz not null default now(),
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references products on delete cascade,
  label_index smallint not null,          -- index into the part_labels asset
  name text not null,
  locked boolean not null default false,
  source text not null check (source in ('auto', 'user')),
  ref_oklab float8[] not null,            -- reference color (§11.3), length 3
  gaussian_count int not null,
  sort_order int not null default 0,
  unique (product_id, label_index)
);

create table colorways (
  created_at timestamptz not null default now(),
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references products on delete cascade,
  name text not null,
  is_original boolean not null default false,  -- exactly one per product; not editable
  is_concept boolean not null default true,     -- shown as "concept colorway" on Drops
  spec jsonb not null,                          -- validated by schemas/colorway.json (§11.2)
  swatch_hex text not null,                     -- color shown on the chip
  sort_order int not null default 0
);

create table renders (
  created_at timestamptz not null default now(),
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references products on delete cascade,
  spec jsonb not null,               -- validated by schemas/render.json (§12)
  job_id uuid,
  asset_id uuid references assets,
  watermarked boolean not null
);

create table drops (
  created_at timestamptz not null default now(),
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null unique references products on delete cascade,
  slug text not null unique,          -- 8-char base58, plus optional vanity on Studio
  title text not null,
  brand_name text,
  visibility drop_visibility not null default 'public',
  shop_url text,
  poll_enabled boolean not null default false,
  colorway_ids uuid[] not null,       -- published subset and order
  published_at timestamptz,
  show_badge boolean not null default true
);
-- RLS: anonymous read when visibility in ('public','unlisted') and published_at is not null.

create table drop_events (
  created_at timestamptz not null default now(),
  id bigserial primary key,
  drop_id uuid not null references drops on delete cascade,
  type text not null check (type in ('view','swatch_tap','sweep_complete','share','cta_shop','cta_make_own','embed_view','video_play')),
  colorway_id uuid,
  visitor_hash text not null,         -- daily HMAC analytics identity; never raw IP
  ref text
);
-- RLS: insert only through the API route (service role). Owners read aggregates through a view.

create table poll_votes (
  created_at timestamptz not null default now(),
  drop_id uuid not null references drops on delete cascade,
  colorway_id uuid not null references colorways on delete cascade,
  voter_hash text not null,           -- stable per-drop HMAC of random browser voter token
  primary key (drop_id, voter_hash)  -- one vote per visitor per drop; a new vote replaces the old
);

create table jobs (
  created_at timestamptz not null default now(),
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references products on delete cascade,
  type job_type not null,
  queue text not null check (queue in ('batch', 'interactive')),
  priority int not null default 0,    -- studio plan +10; interactive +100
  required_profile quality_profile not null, -- exact compatibility filter for every job type
  payload jsonb not null,             -- validated by schemas/jobs/*.json
  status job_status not null default 'queued',
  stage text,
  progress real not null default 0,
  eta_seconds int,
  attempts int not null default 0,
  locked_by text,
  locked_at timestamptz,
  heartbeat_at timestamptz,
  error_code text,
  error_detail text,
  gpu_seconds real not null default 0,
  updated_at timestamptz not null default now()
);
create index on jobs (status, queue, priority desc, created_at);

create table credit_lots (
  created_at timestamptz not null default now(),
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces on delete cascade,
  kind text not null check (kind in ('monthly','purchase','refund','admin')),
  quantity int not null check (quantity > 0),
  remaining int not null check (remaining >= 0 and remaining <= quantity),
  expires_at timestamptz,             -- monthly: period end; purchase/refund: null
  grant_key text not null unique,     -- invoice/period/purchase event business identity
  source_lot_id uuid references credit_lots,
  check (kind <> 'monthly' or expires_at is not null)
);

create table usage_ledger (
  created_at timestamptz not null default now(),
  id bigserial primary key,
  workspace_id uuid not null references workspaces on delete cascade,
  lot_id uuid not null references credit_lots,
  delta int not null check (delta <> 0),
  reason text not null,               -- grant | process_capture | refund
  job_id uuid references jobs on delete set null,
  idempotency_key text not null unique
);

create table subscriptions (
  created_at timestamptz not null default now(),
  workspace_id uuid primary key references workspaces on delete cascade,
  stripe_subscription_id text unique not null,
  plan plan_tier not null,
  status text not null,
  current_period_start timestamptz not null,
  current_period_end timestamptz not null,
  check (current_period_end > current_period_start)
);

-- Domain invariants. API-level validation is additional to these database constraints.
alter table parts add check (array_length(ref_oklab, 1) = 3);
alter table parts add check (label_index between 0 and 255 and gaussian_count >= 0);
alter table jobs add check (progress between 0 and 1 and attempts >= 0 and gpu_seconds >= 0);
alter table jobs add check ((type = 'segment_part') = (queue = 'interactive'));
alter table jobs add check (type <> 'process_capture' or
  coalesce(payload->>'profile' = required_profile::text, false));
create unique index colorways_one_original on colorways(product_id) where is_original;
alter table renders add foreign key (job_id) references jobs;
alter table drops add unique(id, product_id);
alter table colorways add unique(id, product_id);
alter table poll_votes add column product_id uuid not null;
alter table poll_votes add foreign key (drop_id, product_id) references drops(id, product_id) on delete cascade;
alter table poll_votes add foreign key (colorway_id, product_id) references colorways(id, product_id) on delete cascade;
alter table credit_lots add unique(id, workspace_id);
alter table usage_ledger add foreign key(lot_id, workspace_id) references credit_lots(id, workspace_id);
alter table credit_lots add check (kind <> 'purchase' or expires_at is null);
alter table credit_lots add check (kind <> 'refund' or (expires_at is null and source_lot_id is not null));
create unique index ledger_one_debit on usage_ledger(job_id) where reason = 'process_capture';
create unique index ledger_one_refund on usage_ledger(job_id) where reason = 'refund';

create table reports (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  drop_id uuid not null references drops on delete cascade,
  reason text not null,
  details text,
  reporter_email text,
  status text not null default 'open' check(status in ('open','reviewed','dismissed','actioned'))
);

create function public.is_workspace_member(target uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.memberships m where m.workspace_id = target and m.user_id = auth.uid());
$$;
revoke all on function public.is_workspace_member(uuid) from public;
grant execute on function public.is_workspace_member(uuid) to authenticated;

do $$ declare t text; begin
  foreach t in array array['workspaces','memberships','profiles','products','assets','parts','colorways',
    'renders','drops','drop_events','poll_votes','jobs','credit_lots','usage_ledger','subscriptions','reports'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
  foreach t in array array['workspaces','memberships','products','credit_lots','usage_ledger','subscriptions'] loop
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy member_read on public.%I for select to authenticated using (public.is_workspace_member(%s))',
      t, case when t = 'workspaces' then 'id' else 'workspace_id' end);
  end loop;
  foreach t in array array['assets','parts','colorways','renders','drops','jobs'] loop
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy member_read on public.%I for select to authenticated using (exists(select 1 from public.products p where p.id = product_id and public.is_workspace_member(p.workspace_id)))', t);
  end loop;
end $$;
grant select on profiles to authenticated;
grant update(display_name) on profiles to authenticated;
create policy own_profile on profiles for select to authenticated using (user_id = auth.uid());
create policy own_profile_update on profiles for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select on drops to anon;
create policy published_drop on drops for select to anon using (visibility in ('public','unlisted') and published_at is not null);

-- A restricted worker login is provisioned locally by bootstrap, never committed as a credential.
do $$ begin
  if not exists(select 1 from pg_roles where rolname = 'dyedrop_worker') then
    create role dyedrop_worker nologin bypassrls;
  end if;
end $$;
grant usage on schema public to dyedrop_worker;
grant select, insert, update, delete on jobs, products, assets, parts, colorways, renders, drops to dyedrop_worker;
grant select on usage_ledger to dyedrop_worker;
revoke update, delete on usage_ledger from service_role;

create function public.available_credits(target uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(remaining),0) from public.credit_lots
  where workspace_id = target and (expires_at is null or expires_at > now());
$$;

create function public.grant_credits(target uuid, lot_kind text, amount int, expiry timestamptz, business_key text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare lot uuid; existing public.credit_lots; begin
  perform 1 from public.workspaces where id = target for update;
  if not found then raise exception 'workspace missing'; end if;
  select * into existing from public.credit_lots where grant_key = business_key;
  if found then
    if existing.workspace_id <> target or existing.kind <> lot_kind or existing.quantity <> amount
      or existing.expires_at is distinct from expiry then raise exception 'grant key reused with different inputs'; end if;
    return existing.id;
  end if;
  if lot_kind not in ('monthly','purchase','admin') then raise exception 'invalid grant kind'; end if;
  insert into public.credit_lots(workspace_id,kind,quantity,remaining,expires_at,grant_key)
    values(target,lot_kind,amount,amount,expiry,business_key) returning id into lot;
  insert into public.usage_ledger(workspace_id,lot_id,delta,reason,idempotency_key)
    values(target,lot,amount,'grant','grant:' || business_key);
  return lot;
end $$;

create function public.debit_capture_credit(target_job uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare workspace uuid; chosen uuid; begin
  select p.workspace_id into workspace from public.jobs j join public.products p on p.id = j.product_id
    where j.id = target_job and j.type = 'process_capture';
  if workspace is null then raise exception 'capture job missing'; end if;
  perform 1 from public.workspaces where id = workspace for update;
  select lot_id into chosen from public.usage_ledger where job_id = target_job and reason = 'process_capture';
  if found then return chosen; end if;
  select id into chosen from public.credit_lots where workspace_id = workspace and remaining > 0
    and (expires_at is null or expires_at > now())
    order by (kind = 'monthly') desc, expires_at asc nulls last, created_at, id limit 1 for update;
  if chosen is null then raise exception 'insufficient credits'; end if;
  update public.credit_lots set remaining = remaining - 1 where id = chosen;
  insert into public.usage_ledger(workspace_id,lot_id,delta,reason,job_id,idempotency_key)
    values(workspace,chosen,-1,'process_capture',target_job,'debit:' || target_job);
  return chosen;
end $$;

create function public.refund_capture_credit(target_job uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare debit public.usage_ledger; source public.credit_lots; chosen uuid; begin
  select * into debit from public.usage_ledger where job_id = target_job and reason = 'process_capture';
  if not found then raise exception 'debit missing'; end if;
  perform 1 from public.workspaces where id = debit.workspace_id for update;
  select lot_id into chosen from public.usage_ledger where job_id = target_job and reason = 'refund';
  if found then return chosen; end if;
  select * into source from public.credit_lots where id = debit.lot_id for update;
  if source.expires_at is null or source.expires_at > now() then
    chosen := source.id;
    update public.credit_lots set remaining = remaining + 1 where id = chosen;
  else
    insert into public.credit_lots(workspace_id,kind,quantity,remaining,grant_key,source_lot_id)
      values(debit.workspace_id,'refund',1,1,'refund:' || target_job,source.id) returning id into chosen;
  end if;
  insert into public.usage_ledger(workspace_id,lot_id,delta,reason,job_id,idempotency_key)
    values(debit.workspace_id,chosen,1,'refund',target_job,'refund:' || target_job);
  return chosen;
end $$;

revoke all on function public.available_credits(uuid), public.grant_credits(uuid,text,int,timestamptz,text),
  public.debit_capture_credit(uuid), public.refund_capture_credit(uuid) from public, anon, authenticated, dyedrop_worker;
grant execute on function public.available_credits(uuid), public.grant_credits(uuid,text,int,timestamptz,text),
  public.debit_capture_credit(uuid), public.refund_capture_credit(uuid) to service_role;

alter publication supabase_realtime add table public.jobs;
