import { config } from "dotenv";

// Vitest does not auto-load .env, so load the repo-root .env explicitly.
// This file lives at apps/web/test/create-draft.int.test.ts, so ../../../.env
// resolves to the repo root.
config({ path: new URL("../../../.env", import.meta.url).pathname });

import { describe, it, expect } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { createLessonDraft, InvalidLessonInputError, NoOrganizationError } from "../lib/lessons/create-draft.js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const service = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

const admin = createClient(url, service, { auth: { autoRefreshToken: false, persistSession: false } });

// Grade 3 → Toán, matching the seeded subject id in packages/db/seed.sql.
const TOAN_SUBJECT_ID = "11111111-1111-1111-1111-111111111111";

async function makeTeacher(email: string) {
  const { data, error } = await admin.auth.admin.createUser({ email, password: "Passw0rd!", email_confirm: true });
  if (error) throw error;
  const userId = data.user!.id;
  const { data: org } = await admin.from("organizations").insert({ name: `Org ${email}` }).select().single();
  await admin.from("organization_members").insert({ organization_id: org!.id, user_id: userId, role: "owner" });
  const client = createClient(url, anon, { auth: { persistSession: false } });
  await client.auth.signInWithPassword({ email, password: "Passw0rd!" });
  return { userId, orgId: org!.id as string, client };
}

describe("createLessonDraft", () => {
  it("creates a draft lesson_plans row owned by the caller's org, with server-derived education_level_code", async () => {
    const teacher = await makeTeacher(`create_draft_a_${Date.now()}@t.test`);

    const result = await createLessonDraft(teacher.client, teacher.userId, {
      title: "Phép cộng trong phạm vi 1000",
      gradeId: 3,
      subjectId: TOAN_SUBJECT_ID,
      // Client attempts to lie about the education level — server must
      // ignore this and derive "primary" from gradeId=3 instead.
      educationLevelCode: "upper_secondary",
      durationMinutes: 80,
    });

    expect(result).toHaveProperty("id");
    expect(typeof result.id).toBe("string");

    const { data: row, error } = await admin
      .from("lesson_plans")
      .select("id, organization_id, owner_user_id, status, working_revision, education_level_code, grade_id, subject_id")
      .eq("id", result.id)
      .single();

    expect(error).toBeNull();
    expect(row?.organization_id).toBe(teacher.orgId);
    expect(row?.owner_user_id).toBe(teacher.userId);
    expect(row?.status).toBe("draft");
    expect(row?.working_revision).toBe(0);
    // Derived server-side from gradeId=3, NOT the client-supplied "upper_secondary".
    expect(row?.education_level_code).toBe("primary");
  });

  it("rejects invalid input before touching the database", async () => {
    const teacher = await makeTeacher(`create_draft_b_${Date.now()}@t.test`);

    await expect(
      createLessonDraft(teacher.client, teacher.userId, { title: "" }),
    ).rejects.toBeInstanceOf(InvalidLessonInputError);
  });

  it("rejects a caller with no organization membership", async () => {
    const { data, error } = await admin.auth.admin.createUser({
      email: `no_org_${Date.now()}@t.test`,
      password: "Passw0rd!",
      email_confirm: true,
    });
    if (error) throw error;
    const userId = data.user!.id;
    const client = createClient(url, anon, { auth: { persistSession: false } });
    await client.auth.signInWithPassword({ email: data.user!.email!, password: "Passw0rd!" });

    await expect(
      createLessonDraft(client, userId, {
        title: "Bài không org",
        gradeId: 3,
        subjectId: TOAN_SUBJECT_ID,
        durationMinutes: 45,
      }),
    ).rejects.toBeInstanceOf(NoOrganizationError);
  });

  it("a second teacher's anon client cannot read the created draft (RLS)", async () => {
    const a = await makeTeacher(`create_draft_c_${Date.now()}@t.test`);
    const b = await makeTeacher(`create_draft_d_${Date.now()}@t.test`);

    const result = await createLessonDraft(a.client, a.userId, {
      title: "Bài của A",
      gradeId: 3,
      subjectId: TOAN_SUBJECT_ID,
      durationMinutes: 45,
    });

    const asA = await a.client.from("lesson_plans").select("id").eq("id", result.id);
    const asB = await b.client.from("lesson_plans").select("id").eq("id", result.id);

    expect(asA.data?.length).toBe(1);
    expect(asB.data?.length).toBe(0);
  });
});
