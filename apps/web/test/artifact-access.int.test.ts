import { config } from "dotenv";

// Vitest does not auto-load .env, so load the repo-root .env explicitly.
// This file lives at apps/web/test/artifact-access.int.test.ts, so
// ../../../.env resolves to the repo root.
config({ path: new URL("../../../.env", import.meta.url).pathname });

import { describe, it, expect } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { resolveArtifactDownload } from "../lib/artifacts/resolve-download.js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const service = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

const admin = createClient(url, service, { auth: { autoRefreshToken: false, persistSession: false } });

// Grade 3 → Toán, matching the seeded subject id in packages/db/seed.sql
// (same constant used by the other apps/web int tests).
const TOAN_SUBJECT_ID = "11111111-1111-1111-1111-111111111111";
const BUCKET = "artifacts";

/** Signs up + signs in a fresh teacher with their own organization, mirroring create-draft.int.test.ts / packages/db/test/rls.test.ts. */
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

/**
 * Seeds a lesson + version + a READY `artifacts` row for `teacher`, with a
 * real (tiny) object uploaded to the private `artifacts` bucket at its
 * `storage_path` — same `<orgId>/<artifactId>.docx` convention `renderDocx`
 * (`apps/worker/src/jobs/render-docx.ts`) uses, so `createSignedUrl`
 * succeeds against a real object rather than a path that happens to parse.
 */
async function seedReadyArtifact(teacher: { orgId: string; userId: string }) {
  const { data: lesson, error: lessonError } = await admin
    .from("lesson_plans")
    .insert({
      organization_id: teacher.orgId,
      owner_user_id: teacher.userId,
      title: "Artifact access fixture",
      grade_id: 3,
      subject_id: TOAN_SUBJECT_ID,
      education_level_code: "primary",
      duration_minutes: 40,
      status: "ready",
      working_revision: 1,
    })
    .select("id")
    .single();
  if (lessonError) throw lessonError;
  const lessonId = lesson!.id as string;

  const { data: version, error: versionError } = await admin
    .from("lesson_plan_versions")
    .insert({ lesson_plan_id: lessonId, version_number: 1, content: { fake: true }, source_snapshot: {} })
    .select("id")
    .single();
  if (versionError) throw versionError;
  const versionId = version!.id as string;

  const { data: artifact, error: artifactError } = await admin
    .from("artifacts")
    .insert({ organization_id: teacher.orgId, lesson_plan_version_id: versionId, type: "docx", status: "pending" })
    .select("id")
    .single();
  if (artifactError) throw artifactError;
  const artifactId = artifact!.id as string;

  // Idempotent: ignore "already exists" (same pattern as renderDocx).
  const { error: bucketError } = await admin.storage.createBucket(BUCKET, { public: false });
  if (bucketError && !/already exists/i.test(bucketError.message)) throw bucketError;

  const storagePath = `${teacher.orgId}/${artifactId}.docx`;
  const { error: uploadError } = await admin.storage.from(BUCKET).upload(storagePath, Buffer.from("fake docx bytes"), {
    contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    upsert: true,
  });
  if (uploadError) throw uploadError;

  const { error: updateError } = await admin
    .from("artifacts")
    .update({ status: "ready", storage_path: storagePath })
    .eq("id", artifactId);
  if (updateError) throw updateError;

  return { lessonId, versionId, artifactId, storagePath };
}

describe("artifact download cross-org access (RLS art_read)", () => {
  it("the owning teacher's session client can read the artifact row and get a signed download URL", async () => {
    const a = await makeTeacher(`artifact_owner_${Date.now()}@t.test`);
    const seed = await seedReadyArtifact(a);

    const asA = await a.client.from("artifacts").select("id").eq("id", seed.artifactId);
    expect(asA.data?.length).toBe(1);

    const result = await resolveArtifactDownload(a.client, admin, seed.artifactId);
    expect(result.status).toBe("ready");
    if (result.status === "ready") {
      expect(typeof result.url).toBe("string");
      expect(result.url.length).toBeGreaterThan(0);
    }
  });

  it("a different org's teacher cannot read the artifact row (RLS) and gets no download URL — not_found, never a signed url", async () => {
    const a = await makeTeacher(`artifact_owner2_${Date.now()}@t.test`);
    const b = await makeTeacher(`artifact_other_${Date.now()}@t.test`);
    const seed = await seedReadyArtifact(a);

    const asB = await b.client.from("artifacts").select("id").eq("id", seed.artifactId);
    expect(asB.data?.length).toBe(0);

    const result = await resolveArtifactDownload(b.client, admin, seed.artifactId);
    expect(result.status).toBe("not_found");
    expect(result).not.toHaveProperty("url");
  });
});
