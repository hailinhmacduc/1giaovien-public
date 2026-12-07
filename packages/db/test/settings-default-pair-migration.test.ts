import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const migrationsDirectory = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

/** The newest migration that (re)defines the settings RPC — the one in force. */
async function currentSaveTeacherSettings(): Promise<string> {
  const files = (await readdir(migrationsDirectory)).filter((name) => name.endsWith(".sql")).sort();
  let body = "";
  for (const file of files) {
    const sql = await readFile(join(migrationsDirectory, file), "utf8");
    const start = sql.indexOf("create or replace function public.save_teacher_settings");
    if (start === -1) continue;
    body = sql.slice(start);
  }
  expect(body, "no migration defines save_teacher_settings").not.toBe("");
  return body;
}

describe("default lesson grade + subject pair", () => {
  it("is validated against the grade/subject catalog, not against authored outcomes", async () => {
    const body = await currentSaveTeacherSettings();

    // `curriculum_outcomes` holds authored YCCĐ content and is all but empty in
    // production, so gating on it rejected every pair a teacher could pick.
    // `grade_subject_catalog` is the catalog of real combinations.
    const catalogPairCheck = body.slice(body.indexOf("settings_invalid_catalog_pair"));
    expect(body).toContain("public.grade_subject_catalog");
    expect(catalogPairCheck).not.toContain("public.curriculum_outcomes");
  });
});
