-- Track whether a derivative's rendered PPTX is out of date relative to its
-- current slide-scene edits, so the download route can lazily re-render.
-- Existing rows default to not-stale. Writes remain gated by the
-- service-role-only trigger from 0027 (row-level, not column-level), so no
-- policy change is needed here.

alter table public.derivative_outputs
  add column pptx_stale boolean not null default false;
