import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const migrationPath = fileURLToPath(
  new URL("../migrations/0088_sgk_vietocr_candidate_generations.sql", import.meta.url),
);
const operatorAuthorityPath = fileURLToPath(
  new URL("../migrations/0089_sgk_vietocr_candidate_operator_authority.sql", import.meta.url),
);

describe("VietOCR blue/green candidate migration", () => {
  it("keeps candidate sources private and outside the active serving authority", async () => {
    const sql = await readFile(migrationPath, "utf8");

    expect(sql).toContain("create table private.textbook_vietocr_candidate_generations");
    expect(sql).toContain("revoke all on private.textbook_vietocr_candidate_generations");
    expect(sql).toContain("private.textbook_system_certification_source_is_certifiable");
    expect(sql).toContain("private.textbook_system_certification_source_is_current");
    expect(sql).not.toContain(
      "create or replace function private.textbook_system_certification_source_is_current",
    );
    expect(sql).toContain("public serving verifier still calls source_is_current and is unchanged");
  });

  it("reserves an isolated duplicate-source file without changing the edition pointer", async () => {
    const sql = await readFile(migrationPath, "utf8");

    expect(sql).toContain("private.reserve_textbook_vietocr_candidate_generation");
    expect(sql).toContain("vietocr_candidate_generation_id is null");
    expect(sql).not.toMatch(/update public\.textbook_editions[\s\S]*reserve_textbook_vietocr_candidate_generation/u);
  });

  it("blocks regression and atomically activates or rolls back exact pointers", async () => {
    const sql = await readFile(migrationPath, "utf8");

    expect(sql).toContain("private.activate_textbook_vietocr_candidate_generation");
    expect(sql).toContain("textbook_vietocr_candidate_regression");
    expect(sql).toContain("candidate_count < candidate.baseline_certified_lesson_count");
    expect(sql).toContain("active_ingestion_run_id = candidate.candidate_ingestion_run_id");
    expect(sql).toContain("textbook_vietocr_candidate_direct_pointer_forbidden");
    expect(sql).toContain("private.rollback_textbook_vietocr_candidate_generation");
    expect(sql).toContain("active_ingestion_run_id = candidate.baseline_ingestion_run_id");
  });
});

describe("VietOCR candidate operator authority", () => {
  it("requires an exact session-scoped candidate id while leaving ordinary serving current-only", async () => {
    const sql = await readFile(operatorAuthorityPath, "utf8");

    expect(sql).toContain("app.vietocr_candidate_certification_id");
    expect(sql).toContain("private.textbook_system_certification_source_is_certifiable");
    expect(sql).toContain("candidate.id = operator.candidate_id");
    expect(sql).toContain("candidate.state in ('prepared','certifying','ready','active')");
    expect(sql).toContain("operator.candidate_id is not null");
    expect(sql).toContain("classification.classification_version = requested_certification_version");
    expect(sql).toContain("lesson.id = requested_lesson_id");
  });
});
