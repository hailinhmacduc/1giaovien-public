-- Kho học liệu is an original-file library, not a text-extraction pipeline.
-- Existing rows that reached the old extraction lifecycle are normalized to
-- ready so teachers can preview/download the object without a misleading
-- processing failure. Derived text is cleared; the uploaded object remains.

update public.source_documents
   set status = 'ready',
       error_code = null,
       extracted_text = null,
       upload_attempt_token = null,
       upload_attempt_started_at = null,
       processing_started_at = null,
       processing_lease_token = null,
       processing_lease_expires_at = null,
       processing_recovery_at = null,
       processing_attempt_count = 0
 where storage_path is not null
   and (
     status in ('pending', 'processing')
     or (status = 'failed' and error_code in (
       'no_text_extracted',
       'extraction_failed',
       'resource_limit_exceeded',
       'processing_stalled',
       'not_found'
     ))
   );

