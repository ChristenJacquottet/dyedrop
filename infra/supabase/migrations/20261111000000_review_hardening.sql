-- Tighten the applied foundations without rewriting migration history.
alter policy published_drop on public.drops to anon
  using (visibility = 'public' and published_at is not null);

-- Shared workers may claim/update work, but cannot enqueue, move ownership,
-- publish Drops, or delete tenant data. Future output writes need scoped grants.
revoke all on public.jobs, public.products, public.assets, public.parts,
  public.colorways, public.renders, public.drops from dyedrop_worker;
grant select on public.jobs, public.products, public.assets, public.parts,
  public.colorways, public.renders, public.drops to dyedrop_worker;
grant update(status, stage, progress, eta_seconds, attempts, locked_by, locked_at,
  heartbeat_at, error_code, error_detail, gpu_seconds, updated_at) on public.jobs to dyedrop_worker;
grant update(status, scene_meta, error_code, error_detail) on public.products to dyedrop_worker;

-- Billing state can change only through the security-definer primitives.
revoke insert, update, delete, truncate, references, trigger
  on public.credit_lots, public.usage_ledger from service_role;
revoke all on function public.is_workspace_member(uuid) from anon;
alter table public.usage_ledger add constraint ledger_known_reason
  check (reason in ('grant', 'process_capture', 'refund'));

-- Application migrations run as postgres. Global PUBLIC function execute must
-- be revoked globally: per-schema revokes cannot cancel the global default.
alter default privileges revoke execute on functions from public;
alter default privileges in schema public revoke all on tables from anon, authenticated, service_role;
alter default privileges in schema public revoke all on sequences from anon, authenticated, service_role;
alter default privileges in schema public revoke all on functions from anon, authenticated, service_role;

create or replace function public.grant_credits(target uuid, lot_kind text, amount int, expiry timestamptz, business_key text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare lot uuid; existing public.credit_lots; begin
  if business_key is null or business_key = '' or business_key like 'refund:%' then
    raise exception 'invalid or reserved credit grant key';
  end if;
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

create or replace function public.debit_capture_credit(target_job uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare workspace uuid; chosen uuid; begin
  select p.workspace_id into workspace from public.jobs j join public.products p on p.id = j.product_id
    where j.id = target_job and j.type = 'process_capture';
  if workspace is null then raise exception 'capture job missing'; end if;
  perform 1 from public.workspaces where id = workspace for update;
  if exists(select 1 from public.usage_ledger where job_id = target_job and reason = 'refund') then
    raise exception 'refunded job cannot be restarted; create a new capture job';
  end if;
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

create function public.touch_job_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at := clock_timestamp(); return new; end $$;
create trigger jobs_updated_at before update on public.jobs
  for each row execute function public.touch_job_updated_at();
