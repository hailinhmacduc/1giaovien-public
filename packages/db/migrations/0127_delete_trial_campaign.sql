-- Admins can hard-delete a trial campaign so the console list only keeps the
-- campaigns that still matter. Redeemed codes are never destroyed: they are
-- detached from the campaign first so the audit trail (who activated what)
-- survives the delete and the restrict FK does not block it.

create or replace function public.delete_trial_activation_campaign(
  p_campaign_id uuid
)
returns table (deleted_code_count integer, kept_code_count integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  deleted_count integer := 0;
  kept_count integer := 0;
begin
  if p_campaign_id is null then
    raise exception 'trial_campaign_invalid_input' using errcode = '22023';
  end if;

  perform 1
    from public.trial_campaigns
   where id = p_campaign_id
   for update;

  if not found then
    raise exception 'trial_campaign_not_found' using errcode = 'P0001';
  end if;

  update public.account_activation_codes
     set campaign_id = null
   where campaign_id = p_campaign_id
     and status = 'redeemed';
  get diagnostics kept_count = row_count;

  delete from public.account_activation_codes
   where campaign_id = p_campaign_id;
  get diagnostics deleted_count = row_count;

  delete from public.trial_campaigns
   where id = p_campaign_id;

  return query select deleted_count, kept_count;
end;
$$;

revoke all on function public.delete_trial_activation_campaign(uuid) from public, anon, authenticated;
grant execute on function public.delete_trial_activation_campaign(uuid) to service_role;

grant delete on table public.trial_campaigns to service_role;

notify pgrst, 'reload schema';
