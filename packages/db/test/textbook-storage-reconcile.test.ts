import { describe, expect, it, vi } from "vitest";

// @ts-ignore The operational reconciler is plain ESM for direct Node execution.
import { assertTextbookStorageProjectBinding, planTextbookOrphanCleanup, reconcileTextbookOrphans } from "../scripts/textbook-storage-reconcile.mjs";

describe("textbook Storage orphan reconciliation", () => {
  it("binds the local PostgreSQL and Supabase API pair to one explicit database identity", () => {
    expect(assertTextbookStorageProjectBinding({
      databaseUrl: "postgresql://postgres:postgres@127.0.0.1:54322/postgres",
      supabaseUrl: "http://127.0.0.1:54321",
      serviceRoleClaims: { role: "service_role" },
      databaseBinding: { bindingId: "7bb2f405-b097-4cfd-a38e-e1ac55c87267", projectRef: "local" },
    })).toEqual({
      bindingId: "7bb2f405-b097-4cfd-a38e-e1ac55c87267",
      confirmation: "local:127.0.0.1:54322/postgres|http://127.0.0.1:54321|7bb2f405-b097-4cfd-a38e-e1ac55c87267",
      projectRef: "local",
    });

    expect(() => assertTextbookStorageProjectBinding({
      databaseUrl: "postgresql://postgres:postgres@127.0.0.1:54322/postgres",
      supabaseUrl: "http://127.0.0.1:65421",
      serviceRoleClaims: { role: "service_role" },
      databaseBinding: { bindingId: "7bb2f405-b097-4cfd-a38e-e1ac55c87267", projectRef: "local" },
    })).toThrow(/project binding/i);
  });

  it("rejects a hosted database/API/service-key mixed-project combination", () => {
    expect(assertTextbookStorageProjectBinding({
      databaseUrl: "postgresql://postgres:secret@db.project-a.supabase.co:5432/postgres",
      supabaseUrl: "https://project-a.supabase.co",
      serviceRoleClaims: { role: "service_role", ref: "project-a" },
      databaseBinding: { bindingId: "7bb2f405-b097-4cfd-a38e-e1ac55c87267", projectRef: "project-a" },
    })).toMatchObject({ projectRef: "project-a" });

    expect(() => assertTextbookStorageProjectBinding({
      databaseUrl: "postgresql://postgres:secret@db.project-a.supabase.co:5432/postgres",
      supabaseUrl: "https://project-b.supabase.co",
      serviceRoleClaims: { role: "service_role", ref: "project-b" },
      databaseBinding: { bindingId: "7bb2f405-b097-4cfd-a38e-e1ac55c87267", projectRef: "project-a" },
    })).toThrow(/project binding/i);

    expect(() => assertTextbookStorageProjectBinding({
      databaseUrl: "postgresql://postgres:secret@db.project-a.supabase.co:5432/postgres",
      supabaseUrl: "https://project-a.supabase.co",
      serviceRoleClaims: { role: "service_role", ref: "project-b" },
      databaseBinding: { bindingId: "7bb2f405-b097-4cfd-a38e-e1ac55c87267", projectRef: "project-a" },
    })).toThrow(/project binding/i);

    expect(() => assertTextbookStorageProjectBinding({
      databaseUrl: "postgresql://postgres:secret@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres",
      supabaseUrl: "https://project-a.supabase.co",
      serviceRoleClaims: { role: "service_role", ref: "project-a" },
      databaseBinding: { bindingId: "7bb2f405-b097-4cfd-a38e-e1ac55c87267", projectRef: "project-a" },
    })).toThrow(/canonical direct database host/i);
  });

  it("requires a 24 hour grace period and selects only exact old orphan names", () => {
    const now = new Date("2026-08-14T00:00:00.000Z");
    expect(() => planTextbookOrphanCleanup([], { now, graceHours: 23 })).toThrow(/grace/i);
    expect(planTextbookOrphanCleanup([
      { name: "a/old.pdf", createdAt: new Date("2026-08-12T00:00:00.000Z") },
      { name: "b/fresh.pdf", createdAt: new Date("2026-08-13T12:00:00.000Z") },
      { name: "a/old.pdf", createdAt: new Date("2026-08-12T00:00:00.000Z") },
    ], { now, graceHours: 24 })).toEqual(["a/old.pdf"]);
  });

  it("is dry-run by default and requires two exact apply confirmations", async () => {
    const query = vi.fn(async () => ({ rows: [{ name: "a/old.pdf", createdAt: new Date("2026-08-12T00:00:00.000Z") }] }));
    const remove = vi.fn(async () => ({ data: [], error: null }));
    await expect(reconcileTextbookOrphans({ query }, { remove }, {
      now: new Date("2026-08-14T00:00:00.000Z"), graceHours: 24, apply: false,
    })).resolves.toEqual({ candidates: ["a/old.pdf"], deleted: [] });
    expect(remove).not.toHaveBeenCalled();
    await expect(reconcileTextbookOrphans({ query }, { remove }, {
      now: new Date("2026-08-14T00:00:00.000Z"), graceHours: 24, apply: true,
      confirmBucket: "textbooks", confirmEnvironment: "wrong",
    })).rejects.toThrow(/confirmation/i);
  });

  it("protects the canonical registry owner with the same transaction lock through removal", async () => {
    const calls: Array<{ sql: string; parameters: unknown[] }> = [];
    const query = vi.fn(async (sql: string, parameters: unknown[] = []) => {
      calls.push({ sql, parameters });
      if (/^begin$/iu.test(sql)) return { rows: [] };
      if (/pg_advisory_xact_lock/iu.test(sql)) return { rows: [] };
      if (/^commit$/iu.test(sql)) return { rows: [] };
      return { rows: [{ name: "a/old.pdf", createdAt: new Date("2026-08-12T00:00:00.000Z") }] };
    });
    const remove = vi.fn(async () => ({ data: [], error: null }));

    await expect(reconcileTextbookOrphans({ query }, { remove }, {
      now: new Date("2026-08-14T00:00:00.000Z"), graceHours: 24, apply: true,
      confirmBucket: "textbooks", expectedEnvironment: "local/postgres", confirmEnvironment: "local/postgres",
    })).resolves.toEqual({ candidates: ["a/old.pdf"], deleted: ["a/old.pdf"] });

    expect(calls[0]!.sql).toMatch(/textbook_storage_objects[\s\S]*owner\.state/iu);
    expect(calls.map((call) => call.sql)).toEqual(expect.arrayContaining([
      expect.stringMatching(/^begin$/iu),
      expect.stringMatching(/pg_advisory_xact_lock/iu),
      expect.stringMatching(/^commit$/iu),
    ]));
    expect(remove).toHaveBeenCalledWith(["a/old.pdf"]);
  });
});
