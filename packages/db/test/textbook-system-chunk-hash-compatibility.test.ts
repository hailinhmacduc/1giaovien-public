import { readFile } from "node:fs/promises";

import { describe, expect, it } from "vitest";

describe("0069 system chunk hash compatibility", () => {
  it("fixes the whole JSONB merge cast while preserving a verifier-only exact 0068 alias fallback", async () => {
    const migration = await readFile(
      new URL("../migrations/0069_sgk_system_chunk_hash_compatibility.sql", import.meta.url),
      "utf8",
    );
    expect(migration).toContain(") end)::text, 'utf8'");
    expect(migration).toContain("textbook_system_certification_legacy_0068_alias_chunk_validation_hash");
    expect(migration).toContain("textbook_system_certification_chunk_validation_hash_is_valid");
    expect(migration).toContain("alias.alias_validation_hash=private.textbook_system_duplicate_alias_validation_hash");
    expect(migration).toContain("private.textbook_system_certification_chunk_is_trusted(");
    expect(migration).not.toMatch(/\b(insert|update|delete|truncate)\b/iu);
  });

  it("keeps legacy compatibility private and leaves new mapping writes on only the corrected helper", async () => {
    const migration = await readFile(
      new URL("../migrations/0069_sgk_system_chunk_hash_compatibility.sql", import.meta.url),
      "utf8",
    );
    for (const helper of [
      "private.textbook_system_certification_legacy_0068_alias_chunk_validation_hash",
      "private.textbook_system_certification_chunk_validation_hash_is_valid",
    ]) {
      expect(migration).toContain(`revoke all on function ${helper}`);
    }
    expect(migration).not.toMatch(/grant execute on function private\.textbook_system_certification_(legacy_0068_alias_chunk_validation_hash|chunk_validation_hash_is_valid)/u);
    expect(migration).not.toMatch(/enforce_textbook_system_certification[\s\S]*legacy_0068_alias/u);
  });
});

describe("0070 legacy alias helper identifier compatibility", () => {
  it("uses a PostgreSQL-safe private helper name without changing hash semantics", async () => {
    const migration = await readFile(
      new URL("../migrations/0070_sgk_legacy_alias_helper_identifier.sql", import.meta.url),
      "utf8",
    );
    const helper = "sgk_cert_legacy_0068_alias_chunk_hash";
    expect(Buffer.byteLength(helper, "utf8")).toBeLessThanOrEqual(63);
    expect(migration).toContain(`create function private.${helper}`);
    expect(migration).toContain(`private.${helper}(`);
    expect(migration).toContain(`revoke all on function private.${helper}`);
    expect(migration).toContain("drop function private.textbook_system_certification_legacy_0068_alias_chunk_validatio(");
    expect(migration).not.toContain("textbook_system_certification_legacy_0068_alias_chunk_validation_hash");
    expect(migration).not.toMatch(/\b(insert|update|delete|truncate)\b/iu);
    expect(migration).not.toMatch(/\bdrop\s+function\b[^;]*\bcascade\b/iu);
  });
});

describe("0071 verifier execution boundary", () => {
  it("moves only the private boolean verifier behind a hardened definer boundary", async () => {
    const migration = await readFile(
      new URL("../migrations/0071_sgk_system_verifier_execution_boundary.sql", import.meta.url),
      "utf8",
    );
    expect(migration).toMatch(/alter function private\.verify_textbook_system_grounding_package\(uuid\)\s+security definer/iu);
    expect(migration).toMatch(/alter function private\.verify_textbook_system_grounding_package\(uuid\)\s+owner to supabase_admin/iu);
    expect(migration).toMatch(/alter function private\.verify_textbook_system_grounding_package\(uuid\)\s+set search_path=''/iu);
    expect(migration).toMatch(/alter function public\.verify_textbook_system_grounding_package\(uuid\)\s+security invoker/iu);
    expect(migration).toContain(
      "revoke all on function private.textbook_system_certification_chunk_validation_hash_is_valid",
    );
    expect(migration).toMatch(
      /grant execute on function public\.verify_textbook_system_grounding_package\(uuid\)\s+to service_role/iu,
    );
    expect(migration).not.toMatch(/grant execute on function private\.textbook_system_certification_chunk_validation_hash_is_valid/iu);
    expect(migration).not.toMatch(/\b(insert|update|delete|truncate)\b/iu);
    expect(migration).not.toMatch(/\bexecute\s+format\b/iu);
  });
});
