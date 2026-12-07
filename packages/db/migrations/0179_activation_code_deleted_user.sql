-- A redeemed code remains redeemed after its user is deleted. The FK already
-- removes redeemed_by on user deletion, so the check must allow an anonymous
-- redeemed record while preserving its timestamp and campaign counts.
alter table public.account_activation_codes
  drop constraint account_activation_codes_redemption_check;

alter table public.account_activation_codes
  add constraint account_activation_codes_redemption_check
  check (
    (status = 'redeemed' and redeemed_at is not null)
    or (status <> 'redeemed' and redeemed_at is null and redeemed_by is null)
  );
