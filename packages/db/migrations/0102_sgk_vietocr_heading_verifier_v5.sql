-- Permit additive v5 locator revalidation while preserving every immutable
-- v3/v4 proof. The v5 verifier uses a true character window, ordered title
-- matching and a badge-less fallback only when no numbered heading exists.

lock table private.textbook_vietocr_catalog_revalidations in access exclusive mode;

alter table private.textbook_vietocr_catalog_revalidations
  drop constraint textbook_vietocr_catalog_revalidations_verifier_v3_v4_check;

alter table private.textbook_vietocr_catalog_revalidations
  add constraint textbook_vietocr_catalog_revalidations_verifier_v3_v4_v5_check
    check (verifier_version_hash in (
      '5d7755803fd93f2840bd1ff6e132eade9fabf942dd764d147636285237a782bb',
      '281db7191a4f51853d02efeaf6bd53ddd631b581b20097d9582442212ae08fb6',
      'e230029abf051b4a27dba3b768e2495b2cc1400b73223320962300ba0a6e41bb'
    ));

notify pgrst,'reload schema';
