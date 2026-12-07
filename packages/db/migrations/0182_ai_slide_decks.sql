-- AI Slide Canvas: the model designs every slide as HTML itself (instead of
-- filling one of the fixed templates) and an image model draws the
-- illustrations. One row per generated deck; `document` holds the
-- sanitized `ai-slide-deck-v1` JSON (see packages/domain/src/ai-slide-deck.ts).
--
-- `source_text` is a snapshot of what the deck was built from (the lesson
-- plan JSON or the uploaded file's extracted text) so a later "redo this
-- slide" still has the source after the upload intake expires.
-- Writes go through the service role only (web API + worker); teachers can
-- read and delete their own rows.

create table public.ai_slide_decks (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  source_kind text not null
    constraint ai_slide_decks_source_kind_check
    check (source_kind in ('lesson','upload')),
  lesson_plan_version_id uuid references public.lesson_plan_versions(id) on delete set null,
  slide_intake_id uuid references public.slide_intakes(id) on delete set null,
  source_text text not null check (char_length(source_text) between 1 and 200000),
  prompt text not null default '' check (char_length(prompt) <= 2000),
  title text not null check (char_length(trim(title)) between 1 and 300),
  status text not null default 'queued'
    constraint ai_slide_decks_status_check
    check (status in ('queued','generating','ready','updating','failed')),
  document jsonb,
  revision integer not null default 0 check (revision >= 0),
  quota_subscription_id uuid,
  error_code text check (error_code is null or char_length(error_code) <= 120),
  processing_token uuid,
  processing_started_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index ai_slide_decks_owner_idx on public.ai_slide_decks (owner_user_id, created_at desc);

create trigger ai_slide_decks_set_updated_at
  before update on public.ai_slide_decks
  for each row execute function public.set_updated_at();

alter table public.ai_slide_decks enable row level security;
alter table public.ai_slide_decks force row level security;

create policy ai_slide_decks_owner_read on public.ai_slide_decks for select to authenticated
  using (owner_user_id = (select auth.uid()) and private.is_org_member(organization_id));
create policy ai_slide_decks_owner_delete on public.ai_slide_decks for delete to authenticated
  using (owner_user_id = (select auth.uid()) and private.is_org_member(organization_id));

revoke all on public.ai_slide_decks from public, anon, authenticated;
grant select, delete on public.ai_slide_decks to authenticated;
grant all on public.ai_slide_decks to service_role, postgres;

-- Illustrations are private: the web render route downloads them with the
-- service role (after an RLS-bound read of the deck) and inlines them as
-- data URIs, so the bucket never needs to be public.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('ai-slide-images', 'ai-slide-images', false, 10485760, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;
