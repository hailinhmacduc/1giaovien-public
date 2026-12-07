-- Permit additive v4 heading revalidation while preserving every immutable
-- v3 proof. The v4 verifier accepts only bounded uppercase title evidence
-- when a graphical lesson-number badge is absent from OCR text.

lock table private.textbook_vietocr_catalog_revalidations in access exclusive mode;

alter table private.textbook_vietocr_catalog_revalidations
  drop constraint textbook_vietocr_catalog_revalidations_catalog_entry_id_key,
  drop constraint textbook_vietocr_catalog_revalidati_verifier_version_hash_check;

alter table private.textbook_vietocr_catalog_revalidations
  add constraint textbook_vietocr_catalog_revalidations_entry_verifier_key
    unique (catalog_entry_id, verifier_version_hash),
  add constraint textbook_vietocr_catalog_revalidations_verifier_v3_v4_check
    check (verifier_version_hash in (
      '5d7755803fd93f2840bd1ff6e132eade9fabf942dd764d147636285237a782bb',
      '281db7191a4f51853d02efeaf6bd53ddd631b581b20097d9582442212ae08fb6'
    ));

notify pgrst,'reload schema';
