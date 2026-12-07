-- Slide pipeline v2: extracted knowledge, teacher-approved storyboard, the
-- generated deck, and per-slide edit history, all owned by one deck record
-- whose status machine gates concurrent worker claims.

create table public.slide_decks (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  lesson_plan_version_id uuid not null references public.lesson_plan_versions(id) on delete cascade,
  derivative_output_id uuid references public.derivative_outputs(id) on delete set null,
  status text not null default 'draft'
    constraint slide_decks_status_check
    check (status in ('draft','planning','awaiting_review','composing','ready','failed')),
  title text not null check (char_length(trim(title)) between 1 and 300),
  config jsonb not null default '{}'::jsonb,
  knowledge jsonb,
  storyboard jsonb,
  deck jsonb,
  warnings jsonb not null default '[]'::jsonb,
  revision integer not null default 0 check (revision >= 0),
  error_code text,
  processing_token uuid,
  processing_started_at timestamptz,
  expires_at timestamptz not null default (now() + interval '7 days'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index slide_decks_owner_idx on public.slide_decks (owner_user_id, created_at desc);

create table public.slide_deck_slide_revisions (
  id uuid primary key default gen_random_uuid(),
  slide_deck_id uuid not null references public.slide_decks(id) on delete cascade,
  slide_id text not null check (char_length(slide_id) between 1 and 16),
  revision integer not null check (revision >= 0),
  slide jsonb not null,
  created_at timestamptz not null default now(),
  unique (slide_deck_id, slide_id, revision)
);

alter table public.slide_decks enable row level security;
alter table public.slide_decks force row level security;
alter table public.slide_deck_slide_revisions enable row level security;
alter table public.slide_deck_slide_revisions force row level security;

create policy slide_decks_owner_read on public.slide_decks for select to authenticated
  using (owner_user_id = (select auth.uid()) and private.is_org_member(organization_id));
create policy slide_decks_owner_delete on public.slide_decks for delete to authenticated
  using (owner_user_id = (select auth.uid()) and private.is_org_member(organization_id));
create policy slide_deck_revisions_owner_read on public.slide_deck_slide_revisions for select to authenticated
  using (exists (select 1 from public.slide_decks d
                 where d.id = slide_deck_id and d.owner_user_id = (select auth.uid())));

revoke all on public.slide_decks from public, anon, authenticated;
revoke all on public.slide_deck_slide_revisions from public, anon, authenticated;
grant select, delete on public.slide_decks to authenticated;
grant select on public.slide_deck_slide_revisions to authenticated;
grant all on public.slide_decks, public.slide_deck_slide_revisions to service_role, postgres;

-- Claim a deck for the planning worker (knowledge extraction + storyboard
-- drafting). Only 'draft' and 'failed' decks are eligible. The update
-- predicate matches at most one row because it is keyed on the primary key,
-- so `returning 1 into` reliably reports 1 (claimed) or NULL (not claimed) —
-- verified in isolation before shipping this pattern. error_code is cleared
-- on claim so a retried deck does not keep carrying its previous failure
-- reason once it is processing again (symmetric with claim_slide_deck_compose).
create or replace function public.claim_slide_deck_planning(p_deck_id uuid, p_token uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_claimed integer;
begin
  update public.slide_decks
     set status = 'planning', processing_token = p_token, processing_started_at = now(),
         updated_at = now(), error_code = null
   where id = p_deck_id and status in ('draft','failed')
  returning 1 into v_claimed;
  return coalesce(v_claimed, 0) = 1;
end;
$$;

revoke all on function public.claim_slide_deck_planning(uuid, uuid) from public, anon, authenticated;
grant execute on function public.claim_slide_deck_planning(uuid, uuid) to service_role, postgres;

-- Claim a deck for the compose worker (rendering the deck from the
-- teacher-approved storyboard). Decks re-enter this state after a teacher
-- edits a single slide, so 'awaiting_review' (first render) and 'ready'
-- (re-render after an edit) are eligible; 'failed' is also eligible so a
-- deck that failed mid-compose (e.g. bad knowledge/storyboard, model
-- failure) is retryable rather than stuck forever once BullMQ retries the
-- job — this mirrors claim_slide_deck_planning already accepting 'failed'.
-- 'draft'/'planning' decks are not eligible: their storyboard is not yet
-- approved. error_code is cleared on claim so a retried deck does not keep
-- showing its previous failure reason once it is composing again.
create or replace function public.claim_slide_deck_compose(p_deck_id uuid, p_token uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_claimed integer;
begin
  update public.slide_decks
     set status = 'composing', processing_token = p_token, processing_started_at = now(),
         updated_at = now(), error_code = null
   where id = p_deck_id and status in ('awaiting_review','ready','failed')
  returning 1 into v_claimed;
  return coalesce(v_claimed, 0) = 1;
end;
$$;

revoke all on function public.claim_slide_deck_compose(uuid, uuid) from public, anon, authenticated;
grant execute on function public.claim_slide_deck_compose(uuid, uuid) to service_role, postgres;

notify pgrst, 'reload schema';
