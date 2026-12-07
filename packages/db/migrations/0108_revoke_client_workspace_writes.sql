-- Workspaces are created by the service role only.
--
-- `organizations` and `organization_members` grant INSERT/UPDATE/DELETE to
-- `anon` and `authenticated`, while RLS carries a SELECT policy alone. Those
-- writes are already refused, so the grant buys nothing — but it means a
-- single future INSERT policy would silently re-open two escalation paths:
--   * minting an organization for oneself, which is how the signup trial
--     trigger removed in 0107 used to be reached, and
--   * inserting oneself into an organization that already holds a TEAM
--     subscription, which `has_active_billing_subscription` accepts as an
--     entitlement for every member.
--
-- `ensureUserWorkspace` and the admin account service both write through the
-- service role, so removing the client-side write grants changes no supported
-- flow. Reads stay untouched.

revoke insert, update, delete on public.organizations from anon, authenticated;
revoke insert, update, delete on public.organization_members from anon, authenticated;

notify pgrst, 'reload schema';
