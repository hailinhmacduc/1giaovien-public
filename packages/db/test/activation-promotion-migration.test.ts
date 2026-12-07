import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

describe("activation promotion migration contract", () => {
  it("defines a singleton service-only config, audit trail, and atomic revision RPC", async () => {
    const migration = await readFile(new URL("../migrations/0174_activation_promotion_config.sql", import.meta.url), "utf8");
    expect(migration).toContain("create table if not exists public.activation_promotion_configs");
    expect(migration).toContain("check (id = 1)");
    expect(migration).toContain("create table if not exists public.activation_promotion_config_audit");
    expect(migration).toContain("grant select, insert, update on table public.activation_promotion_configs to service_role");
    expect(migration).toContain("revoke all on table public.activation_promotion_configs from public, anon, authenticated");
    expect(migration).toContain("create or replace function public.update_activation_promotion_config");
    expect(migration).toContain("activation_promotion_conflict");
    expect(migration).toContain("grant execute on function public.update_activation_promotion_config(integer, uuid, jsonb) to service_role");
    expect(migration).toContain("MIỄN PHÍ MÃ KÍCH HOẠT");
  });
});
