-- Reusable promotion codes were hash-only, so the plaintext was visible exactly
-- once, in the browser session that created it. Keep a second, reversible copy
-- encrypted with the server-held ACTIVATION_CODE_SECRET_KEY (AES-256-GCM,
-- "v1.<iv>.<tag>.<ct>") so Admin can copy a code at any time. Redemption still
-- matches on code_hash only; reading the database alone does not reveal a code.

alter table public.account_promotion_codes
  add column if not exists code_secret text
    constraint account_promotion_codes_secret_format
    check (code_secret is null or code_secret ~ '^v1\.[A-Za-z0-9+/=]+\.[A-Za-z0-9+/=]+\.[A-Za-z0-9+/=]+$');

notify pgrst, 'reload schema';
