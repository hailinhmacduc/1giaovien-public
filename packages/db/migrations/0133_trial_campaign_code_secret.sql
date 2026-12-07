-- Trial campaign codes were hash-only, so the plaintext existed solely in the
-- browser session that created the campaign. Anyone reopening the console --
-- including the primary admin -- lost the ability to copy a code. Keeping a
-- reversible copy next to the hash restores that, encrypted with a server-held
-- key so a database dump alone never yields a usable activation code.

alter table public.account_activation_codes
  add column if not exists code_secret text;

comment on column public.account_activation_codes.code_secret is
  'AES-256-GCM ciphertext of the plaintext activation code, encrypted by the web server with ACTIVATION_CODE_SECRET_KEY. Null for codes issued before this column existed and whenever no key is configured.';

-- The creating function grows a secrets array. Postgres cannot re-create a
-- function with a different argument list, and leaving the 7-argument version
-- behind would make a defaulted 8th argument ambiguous, so the old signature is
-- dropped in the same transaction that installs the new one.
drop function if exists public.create_trial_activation_campaign(uuid, text, text, integer, integer, timestamptz, text[]);

create or replace function public.create_trial_activation_campaign(
  p_created_by uuid,
  p_name text,
  p_plan text,
  p_duration_days integer,
  p_code_count integer,
  p_expires_at timestamptz,
  p_code_hashes text[],
  p_code_secrets text[]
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
     or (p_code_secrets is not null and pg_catalog.cardinality(p_code_secrets) <> p_code_count)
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

  -- The secrets array is positional: entry N belongs to hash N. Unnesting both
  -- together keeps that pairing even though the rows are inserted in one shot.
  insert into public.account_activation_codes (
    code_hash, code_secret, plan, duration_days, expires_at, campaign_id
  )
  select
    pairs.hash_value,
    case when p_code_secrets is null then null else p_code_secrets[pairs.position] end,
    p_plan,
    p_duration_days,
    p_expires_at,
    campaign.id
  from pg_catalog.unnest(p_code_hashes) with ordinality as pairs(hash_value, position);

  return campaign;
exception
  when unique_violation then
    raise exception 'trial_campaign_code_collision' using errcode = '23505';
end;
$$;

revoke all on function public.create_trial_activation_campaign(uuid, text, text, integer, integer, timestamptz, text[], text[]) from public, anon, authenticated;
grant execute on function public.create_trial_activation_campaign(uuid, text, text, integer, integer, timestamptz, text[], text[]) to service_role;

notify pgrst, 'reload schema';
