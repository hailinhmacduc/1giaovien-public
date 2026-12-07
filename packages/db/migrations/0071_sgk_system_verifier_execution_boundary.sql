-- The public verifier remains the service-only API. Its private package
-- verifier must cross intentionally private hash helpers, so run that exact
-- boolean-only verifier as its hardened owner instead of broadening helper ACLs.

alter function private.verify_textbook_system_grounding_package(uuid)
  owner to supabase_admin;
alter function private.verify_textbook_system_grounding_package(uuid)
  security definer;
alter function private.verify_textbook_system_grounding_package(uuid)
  set search_path='';

revoke all on function private.verify_textbook_system_grounding_package(uuid)
from public,anon,authenticated,service_role;
grant execute on function private.verify_textbook_system_grounding_package(uuid)
to service_role;

-- Keep the public retry-chain wrapper invoker-only and service-only.
alter function public.verify_textbook_system_grounding_package(uuid)
  security invoker;
alter function public.verify_textbook_system_grounding_package(uuid)
  set search_path='';
revoke all on function public.verify_textbook_system_grounding_package(uuid)
from public,anon,authenticated,service_role;
grant execute on function public.verify_textbook_system_grounding_package(uuid)
to service_role;

-- This nested compatibility helper must never become a directly callable API.
revoke all on function private.textbook_system_certification_chunk_validation_hash_is_valid(
  text,uuid,uuid,uuid,text,text,integer,integer,text,text,text[],text,text,text
) from public,anon,authenticated,service_role;

notify pgrst,'reload schema';
