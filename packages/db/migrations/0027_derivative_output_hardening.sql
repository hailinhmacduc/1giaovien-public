-- Keep generated derivative rows authoritative: authenticated clients may
-- read rows through RLS, but only the first-party BFF and worker service role
-- may create or change generation state, config, content, answer keys, and
-- private Storage paths.
-- Rollback before use: restore the service-role-only write path only after
-- reviewing derivative_outputs rows; do not drop existing generated files.

revoke insert, update, delete on table public.derivative_outputs from anon, authenticated;

create or replace function private.guard_derivative_output_authoritative_write()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if current_user not in ('postgres', 'service_role') then
    raise insufficient_privilege using
      message = 'derivative_output_authoritative_write_forbidden';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

revoke all on function private.guard_derivative_output_authoritative_write() from public, anon, authenticated;
grant execute on function private.guard_derivative_output_authoritative_write() to service_role;

drop trigger if exists t_derivative_outputs_authoritative_write on public.derivative_outputs;
create trigger t_derivative_outputs_authoritative_write
  before insert or update or delete on public.derivative_outputs
  for each row execute function private.guard_derivative_output_authoritative_write();
