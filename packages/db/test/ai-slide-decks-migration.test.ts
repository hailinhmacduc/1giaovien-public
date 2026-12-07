import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

describe("ai_slide_decks migration contract", () => {
  it("owner-only reads, service-only writes, bounded columns and a private image bucket", async () => {
    const migration = await readFile(new URL("../migrations/0182_ai_slide_decks.sql", import.meta.url), "utf8");
    expect(migration).toContain("create table public.ai_slide_decks");
    expect(migration).toContain("check (status in ('queued','generating','ready','updating','failed'))");
    expect(migration).toContain("check (source_kind in ('lesson','upload'))");
    expect(migration).toContain("alter table public.ai_slide_decks enable row level security");
    expect(migration).toContain("alter table public.ai_slide_decks force row level security");
    expect(migration).toContain("owner_user_id = (select auth.uid()) and private.is_org_member(organization_id)");
    expect(migration).toContain("revoke all on public.ai_slide_decks from public, anon, authenticated");
    expect(migration).toContain("grant select, delete on public.ai_slide_decks to authenticated");
    expect(migration).not.toMatch(/grant[^;]*(insert|update)[^;]*to authenticated/iu);
    expect(migration).toContain("'ai-slide-images'");
    expect(migration).toContain("array['image/jpeg','image/png','image/webp']");
  });
});
