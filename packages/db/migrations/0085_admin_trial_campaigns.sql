-- Trial campaigns group unique, single-use activation codes without storing
-- plaintext. The web server generates code strings and passes only hashes here.

create table public.trial_campaigns (
  id uuid primary key default gen_random_uuid(),
  name text not null
    constraint trial_campaigns_name_check
    check (pg_catalog.char_length(pg_catalog.btrim(name)) between 1 and 120),
  plan text not null
    constraint trial_campaigns_plan_check
    check (plan in ('lite', 'medium', 'pro', 'max')),
  duration_days integer not null
    constraint trial_campaigns_duration_check
    check (duration_days between 1 and 3650),
  code_count integer not null
    constraint trial_campaigns_code_count_check
    check (code_count between 1 and 1000),
  expires_at timestamptz,
  status text not null default 'active'
    constraint trial_campaigns_status_check
    check (status in ('active', 'revoked', 'expired')),
  created_at timestamptz not null default now(),
  created_by uuid not null references auth.users(id) on delete restrict,
  revoked_at timestamptz,
  revoked_by uuid references auth.users(id) on delete set null,
  constraint trial_campaigns_expiry_check
    check (expires_at is null or expires_at > created_at),
  constraint trial_campaigns_revoke_metadata_check
    check ((status = 'revoked') = (revoked_at is not null and revoked_by is not null))
);

alter table public.account_activation_codes
  add column campaign_id uuid references public.trial_campaigns(id) on delete restrict;

create index trial_campaigns_created_at_idx
  on public.trial_campaigns (created_at desc);

create index account_activation_codes_campaign_idx
  on public.account_activation_codes (campaign_id, created_at desc);

alter table public.trial_campaigns enable row level security;
revoke all on table public.trial_campaigns from public, anon, authenticated;
grant select, insert, update on table public.trial_campaigns to service_role;

create or replace function public.create_trial_activation_campaign(
  p_created_by uuid,
  p_name text,
  p_plan text,
  p_duration_days integer,
  p_code_count integer,
  p_expires_at timestamptz,
  p_code_hashes text[]
)
returns public.trial_campaigns
language plpgsql
security definer
set search_path = ''
as $$
declare
  campaign public.trial_campaigns;
  distinct_hash_count integer;
begin
  if p_created_by is null
     or p_name is null
     or pg_catalog.char_length(pg_catalog.btrim(p_name)) not between 1 and 120
     or p_plan not in ('lite', 'medium', 'pro', 'max')
     or p_duration_days not between 1 and 3650
     or p_code_count not between 1 and 1000
     or p_code_hashes is null
     or pg_catalog.cardinality(p_code_hashes) <> p_code_count
     or (p_expires_at is not null and p_expires_at <= pg_catalog.now()) then
    raise exception 'trial_campaign_invalid_input' using errcode = '22023';
  end if;

  select pg_catalog.count(distinct hash_value)::integer
    into distinct_hash_count
    from pg_catalog.unnest(p_code_hashes) as hashes(hash_value)
   where hash_value ~ '^[a-f0-9]{64}$';

  if distinct_hash_count <> p_code_count then
    raise exception 'trial_campaign_invalid_hashes' using errcode = '22023';
  end if;

  insert into public.trial_campaigns (
    name, plan, duration_days, code_count, expires_at, created_by
  ) values (
    pg_catalog.btrim(p_name), p_plan, p_duration_days, p_code_count, p_expires_at, p_created_by
  ) returning * into campaign;

  insert into public.account_activation_codes (
    code_hash, plan, duration_days, expires_at, campaign_id
  )
  select hash_value, p_plan, p_duration_days, p_expires_at, campaign.id
    from pg_catalog.unnest(p_code_hashes) as hashes(hash_value);

  return campaign;
exception
  when unique_violation then
    raise exception 'trial_campaign_code_collision' using errcode = '23505';
end;
$$;

revoke all on function public.create_trial_activation_campaign(uuid, text, text, integer, integer, timestamptz, text[]) from public, anon, authenticated;
grant execute on function public.create_trial_activation_campaign(uuid, text, text, integer, integer, timestamptz, text[]) to service_role;

create or replace function public.revoke_trial_activation_campaign(
  p_campaign_id uuid,
  p_actor_id uuid
)
returns public.trial_campaigns
language plpgsql
security definer
set search_path = ''
as $$
declare
  campaign public.trial_campaigns;
begin
  if p_campaign_id is null or p_actor_id is null then
    raise exception 'trial_campaign_invalid_input' using errcode = '22023';
  end if;

  select *
    into campaign
    from public.trial_campaigns
   where id = p_campaign_id
   for update;

  if not found then
    raise exception 'trial_campaign_not_found' using errcode = 'P0001';
  end if;

  update public.account_activation_codes
     set status = 'revoked'
   where campaign_id = p_campaign_id
     and status = 'available';

  if campaign.status <> 'revoked' then
    update public.trial_campaigns
       set status = 'revoked', revoked_at = pg_catalog.now(), revoked_by = p_actor_id
     where id = p_campaign_id
     returning * into campaign;
  end if;

  return campaign;
end;
$$;

revoke all on function public.revoke_trial_activation_campaign(uuid, uuid) from public, anon, authenticated;
grant execute on function public.revoke_trial_activation_campaign(uuid, uuid) to service_role;

notify pgrst, 'reload schema';
