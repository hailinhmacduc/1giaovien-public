-- Signing up must never hand out a plan by itself.
--
-- 0080 shipped `billing_bootstrap_legacy_subscription` as an AFTER INSERT
-- trigger on `organization_members` so that organizations already present at
-- the pricing rollout kept a canonical subscription row. The trigger was never
-- limited to that rollout, and `ensureUserWorkspace` inserts an owner
-- membership for every brand-new account, so each signup (Google or email)
-- silently received an ACTIVE LITE subscription for one month with
-- `activation_source = 'TRIAL'`.
--
-- Access may only come from an activation code (0082 legacy bridge), a payment
-- (`billing_activate_order`) or a referral grant (0084). Those paths all create
-- the subscription row themselves, so dropping this trigger leaves an account
-- with no subscription until it is licensed, which the middleware gate and
-- `getAccountEntitlement` already treat as "no access".
--
-- Existing wrongly granted rows are not touched here; they are reconciled
-- operationally so this migration stays replayable.

drop trigger if exists billing_bootstrap_subscription on public.organization_members;
drop function if exists public.billing_bootstrap_legacy_subscription();

notify pgrst, 'reload schema';
