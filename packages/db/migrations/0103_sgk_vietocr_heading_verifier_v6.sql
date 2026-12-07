-- Permit additive v6 locator revalidation while preserving every immutable
-- v3/v4/v5 proof. The v6 verifier bounds the contiguous raw heading window
-- before uppercase filtering and requires exact badge binding for one-word
-- titles.

lock table private.textbook_vietocr_catalog_revalidations in access exclusive mode;

alter table private.textbook_vietocr_catalog_revalidations
  drop constraint textbook_vietocr_catalog_revalidations_verifier_v3_v4_v5_check;

alter table private.textbook_vietocr_catalog_revalidations
  add constraint textbook_vietocr_revalidations_verifier_v3_v4_v5_v6_check
    check (verifier_version_hash in (
      '5d7755803fd93f2840bd1ff6e132eade9fabf942dd764d147636285237a782bb',
      '281db7191a4f51853d02efeaf6bd53ddd631b581b20097d9582442212ae08fb6',
      'e230029abf051b4a27dba3b768e2495b2cc1400b73223320962300ba0a6e41bb',
      '6549f2d6e3f206340f1f1e07230889b52cf4cc2e0c35682e44d528566be3cda9'
    ));

notify pgrst,'reload schema';
