import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

const migrationUrl = new URL("../migrations/0183_homeroom_save_student_profile_vn_fields.sql", import.meta.url);
const originalUrl = new URL("../migrations/0036_homeroom_student_profiles.sql", import.meta.url);

const VN_COLUMNS = [
  "ethnicity",
  "birth_place",
  "permanent_address",
  "father_name",
  "father_occupation",
  "mother_name",
  "mother_occupation",
  "health_note",
  "policy_group",
  "youth_union_status",
];

describe("homeroom save student profile migration", () => {
  it("writes the ten Vietnamese profile columns that editing used to drop", async () => {
    const sql = await readFile(migrationUrl, "utf8");
    for (const column of VN_COLUMNS) {
      expect(sql).toContain(`${column} = nullif(p_profile->>'${column}', '')`);
    }
  });

  it("grants authenticated UPDATE on those columns, since the RPC runs as the caller", async () => {
    // 0036 grants UPDATE column by column. Without this grant the new UPDATE
    // makes every profile edit fail with "permission denied".
    const sql = await readFile(migrationUrl, "utf8");
    const grant = sql.match(/grant update \(([^)]*)\)\s+on table public\.homeroom_students to authenticated;/u);
    expect(grant).not.toBeNull();
    const granted = grant![1]!.split(",").map((column) => column.trim());
    expect(granted.sort()).toEqual([...VN_COLUMNS].sort());
  });

  it("keeps the 0036 signature, invoker rights and every original guard", async () => {
    const [sql, original] = await Promise.all([readFile(migrationUrl, "utf8"), readFile(originalUrl, "utf8")]);
    expect(sql).toContain("create or replace function public.homeroom_save_student_profile(\n  p_class_id uuid,\n  p_student_id uuid,\n  p_profile jsonb\n)\nreturns void");
    expect(sql).toContain("security invoker\nset search_path = public");
    for (const guard of [
      "homeroom_unauthorized",
      "homeroom_class_forbidden",
      "homeroom_class_not_found",
      "homeroom_multiple_primary_guardians",
      "homeroom_active_membership_not_found",
      "homeroom_group_not_in_class",
      "homeroom_student_not_found",
      "homeroom_active_group_outside_class",
      "homeroom_guardian_not_found",
    ]) {
      expect(original).toContain(guard);
      expect(sql).toContain(guard);
    }
  });

  it("removes guardians left out of the list, but only when the list was sent and never history", async () => {
    const sql = await readFile(migrationUrl, "utf8");
    expect(sql).toContain("if p_profile ? 'guardians' then");
    expect(sql).toMatch(/homeroom_leave_requests[\s\S]*homeroom_parent_notification_logs[\s\S]*raise exception 'homeroom_guardian_in_use' using errcode = '23503'/u);
    expect(sql).toMatch(/delete from homeroom_guardians\s+where student_id = p_student_id\s+and organization_id = v_org_id\s+and id <> all \(v_kept_guardian_ids\);/u);
  });
});
