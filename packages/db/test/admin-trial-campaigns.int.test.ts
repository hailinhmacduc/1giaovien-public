import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

describe("admin trial campaign migration contract", () => {
  it("defines the grouped campaign table, code link, and atomic creation RPC", async () => {
    const migration = await readFile(new URL("../migrations/0085_admin_trial_campaigns.sql", import.meta.url), "utf8");

    expect(migration).toContain("create table public.trial_campaigns");
    expect(migration).toContain("code_count integer not null");
    expect(migration).toContain("campaign_id uuid");
    expect(migration).toContain("create or replace function public.create_trial_activation_campaign");
    expect(migration).toContain("security definer");
    expect(migration).toContain("grant execute on function public.create_trial_activation_campaign");
  });
});

describe("trial campaign code secret migration contract", () => {
  it("adds the reversible code column and pairs secrets with hashes by position", async () => {
    const migration = await readFile(new URL("../migrations/0133_trial_campaign_code_secret.sql", import.meta.url), "utf8");

    expect(migration).toContain("add column if not exists code_secret text");
    // The old 7-argument signature must go, or a defaulted 8th argument would
    // make every existing call ambiguous.
    expect(migration).toContain("drop function if exists public.create_trial_activation_campaign(uuid, text, text, integer, integer, timestamptz, text[])");
    expect(migration).toContain("p_code_secrets text[]");
    expect(migration).toContain("with ordinality");
    expect(migration).toContain("grant execute on function public.create_trial_activation_campaign(uuid, text, text, integer, integer, timestamptz, text[], text[]) to service_role");
    expect(migration).not.toContain("grant execute on function public.create_trial_activation_campaign(uuid, text, text, integer, integer, timestamptz, text[]) to authenticated");
  });
});
