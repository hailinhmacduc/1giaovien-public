import { config } from "dotenv";
config({ path: new URL("../../../.env", import.meta.url).pathname });

import { afterAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import JSZip from "jszip";
import { isSafeDerivativeStoragePath } from "@soanday/domain";
import { generateDerivative } from "../src/jobs/generate-derivative.js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
const SUBJECT_ID = "11111111-1111-1111-1111-111111111111";
const fixturePlan = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../../packages/ai-contracts/test/fixtures/lesson_plan_example.json"), "utf8"));
const userIds: string[] = [];
const organizationIds: string[] = [];
const storagePaths: string[] = [];

async function seedVersion() {
  const email = `derivative_worker_${Date.now()}_${Math.random().toString(36).slice(2)}@t.test`;
  const { data: created, error: userError } = await admin.auth.admin.createUser({ email, email_confirm: true });
  if (userError) throw userError;
  const userId = created.user!.id;
  userIds.push(userId);
  const { data: org, error: orgError } = await admin.from("organizations").insert({ name: `Org ${email}` }).select("id").single();
  if (orgError) throw orgError;
  const organizationId = org!.id as string;
  organizationIds.push(organizationId);
  const { error: memberError } = await admin.from("organization_members").insert({ organization_id: organizationId, user_id: userId, role: "owner" });
  if (memberError) throw memberError;
  const { data: lesson, error: lessonError } = await admin.from("lesson_plans").insert({ organization_id: organizationId, owner_user_id: userId, title: fixturePlan.metadata.title, grade_id: fixturePlan.metadata.grade, subject_id: SUBJECT_ID, education_level_code: fixturePlan.metadata.educationLevel, duration_minutes: fixturePlan.metadata.durationMinutes, status: "ready", working_revision: 1 }).select("id").single();
  if (lessonError) throw lessonError;
  const { data: version, error: versionError } = await admin.from("lesson_plan_versions").insert({ lesson_plan_id: lesson!.id, version_number: 1, content: fixturePlan, source_snapshot: {} }).select("id").single();
  if (versionError) throw versionError;
  return { organizationId, versionId: version!.id as string, lessonId: lesson!.id as string, userId };
}

async function seedOutput(seed: Awaited<ReturnType<typeof seedVersion>>, kind: "slide" | "quiz" | "worksheet", config: Record<string, unknown> = {}) {
  const { data, error } = await admin.from("derivative_outputs").insert({ organization_id: seed.organizationId, lesson_plan_version_id: seed.versionId, created_by_user_id: (await admin.from("lesson_plans").select("owner_user_id").eq("id", (await admin.from("lesson_plan_versions").select("lesson_plan_id").eq("id", seed.versionId).single()).data!.lesson_plan_id).single()).data!.owner_user_id, kind, status: "queued", config, config_hash: `${kind}-${Date.now()}-${Math.random()}` }).select("id").single();
  if (error) throw error;
  storagePaths.push(`${seed.organizationId}/${data!.id}.${kind === "slide" ? "pptx" : "docx"}`);
  return data!.id as string;
}

async function seedReadyMaterial(seed: Awaited<ReturnType<typeof seedVersion>>, text?: string) {
  const sourceId = crypto.randomUUID();
  const inserted = await admin.from("source_documents").insert({
    id: sourceId,
    organization_id: seed.organizationId,
    uploaded_by_user_id: seed.userId,
    filename: `derivative-source-${sourceId}.pdf`,
    mime_type: "application/pdf",
    size_bytes: 10,
    storage_path: `${seed.organizationId}/${sourceId}/source.pdf`,
    status: "ready",
    grade_id: fixturePlan.metadata.grade,
    subject_id: SUBJECT_ID,
  });
  if (inserted.error) throw inserted.error;
  if (text !== undefined) {
    const chunk = await admin.from("source_chunks").insert({
      source_document_id: sourceId,
      chunk_index: 0,
      text,
      page_start: 12,
      page_end: 12,
    });
    if (chunk.error) throw chunk.error;
  }
  return sourceId;
}

afterAll(async () => {
  if (organizationIds.length > 0) {
    const outputs = await admin.from("derivative_outputs").select("storage_path").in("organization_id", organizationIds);
    const persistedPaths = (outputs.data ?? []).map((row) => row.storage_path as string | null).filter((path): path is string => Boolean(path));
    const paths = [...new Set([...storagePaths, ...persistedPaths])];
    if (paths.length > 0) await admin.storage.from("derivatives").remove(paths);
  } else if (storagePaths.length > 0) {
    await admin.storage.from("derivatives").remove(storagePaths);
  }
  if (organizationIds.length > 0) await admin.from("organizations").delete().in("id", organizationIds);
  for (const userId of userIds) await admin.auth.admin.deleteUser(userId);
});

describe("generateDerivative", () => {
  it("renders quiz and worksheet outputs and records answer keys", async () => {
    const seed = await seedVersion();
    for (const kind of ["quiz", "worksheet"] as const) {
      const id = await seedOutput(seed, kind);
      await generateDerivative({ derivativeId: id });
      const { data: row, error } = await admin.from("derivative_outputs").select("status, storage_path, content, answer_key").eq("id", id).single();
      if (error) throw error;
      expect(row?.status).toBe("ready");
      expect(isSafeDerivativeStoragePath(row?.storage_path, seed.organizationId, id, kind)).toBe(true);
      if (row?.storage_path) storagePaths.push(row.storage_path as string);
      expect(row?.content).toBeTruthy();
      expect(row?.answer_key).toBeTruthy();
      if (kind === "quiz") {
        const quiz = row?.content as { questions: Array<{ id: string; correctAnswer: string; explanation: string }> };
        expect(row?.answer_key).toEqual(quiz.questions.map(({ id, correctAnswer: answer, explanation }) => ({ id, answer, explanation })));
      }
      const { data: file, error: downloadError } = await admin.storage.from("derivatives").download(row!.storage_path as string);
      if (downloadError) throw downloadError;
      const archive = await JSZip.loadAsync(await file!.arrayBuffer());
      expect(archive.files).not.toEqual({});
      if (kind === "quiz") {
        expect(await archive.file("word/document.xml")!.async("string")).toContain("Đáp án và giải thích");
      }
    }
  });

  it("fails a leftover job for a retired slide row instead of rendering it", async () => {
    const seed = await seedVersion();
    const id = await seedOutput(seed, "slide", { designStyle: "vibrant" });
    await expect(generateDerivative({ derivativeId: id })).rejects.toThrow("no longer generated");
    const row = await admin.from("derivative_outputs").select("status, error_code").eq("id", id).single();
    if (row.error) throw row.error;
    expect(row.data).toEqual({ status: "failed", error_code: "unsupported_derivative_kind" });
  });

  it("marks invalid source content failed", async () => {
    const seed = await seedVersion();
    const { data: badVersion, error: badVersionError } = await admin.from("lesson_plan_versions").insert({ lesson_plan_id: (await admin.from("lesson_plan_versions").select("lesson_plan_id").eq("id", seed.versionId).single()).data!.lesson_plan_id, version_number: 2, content: { invalid: true }, source_snapshot: {} }).select("id").single();
    if (badVersionError) throw badVersionError;
    const { data: lesson } = await admin.from("lesson_plans").select("owner_user_id").eq("id", (await admin.from("lesson_plan_versions").select("lesson_plan_id").eq("id", seed.versionId).single()).data!.lesson_plan_id).single();
    const { data: output, error } = await admin.from("derivative_outputs").insert({ organization_id: seed.organizationId, lesson_plan_version_id: badVersion!.id, created_by_user_id: lesson!.owner_user_id, kind: "quiz", status: "queued", config: {}, config_hash: `bad-${Date.now()}` }).select("id").single();
    if (error) throw error;
    storagePaths.push(`${seed.organizationId}/${output!.id}.docx`);
    await expect(generateDerivative({ derivativeId: output!.id })).rejects.toThrow();
    const { data: row, error: rowError } = await admin.from("derivative_outputs").select("status, error_code").eq("id", output!.id).single();
    if (rowError) throw rowError;
    expect(row?.status).toBe("failed");
    expect(row?.error_code).toBe("invalid_lesson_plan");
  });

  it("derives from the immutable version and honors the persisted typed config", async () => {
    const seed = await seedVersion();
    const mutable = structuredClone(fixturePlan);
    mutable.metadata.title = "MUTABLE WORKING CONTENT MUST NOT BE READ";
    const changed = await admin.from("lesson_plans").update({ working_content: mutable }).eq("id", seed.lessonId);
    if (changed.error) throw changed.error;
    const { data: output, error } = await admin.from("derivative_outputs").insert({
      organization_id: seed.organizationId,
      lesson_plan_version_id: seed.versionId,
      created_by_user_id: seed.userId,
      kind: "quiz",
      status: "queued",
      config: {
        sourceDocumentIds: [],
        questionCount: 1,
        questionTypes: ["short_answer"],
        difficultyDistribution: { remember: 100, understand: 0, apply: 0, advanced: 0 },
        includeAnswerKey: false,
      },
      config_hash: `immutable-${Date.now()}-${Math.random()}`,
    }).select("id").single();
    if (error) throw error;
    storagePaths.push(`${seed.organizationId}/${output!.id}.docx`);

    await generateDerivative({ derivativeId: output!.id });

    const row = await admin.from("derivative_outputs").select("status, storage_path, content, answer_key").eq("id", output!.id).single();
    if (row.error) throw row.error;
    expect(row.data?.status).toBe("ready");
    expect((row.data?.content as { title: string; questions: unknown[] }).title).toContain(fixturePlan.metadata.title);
    expect((row.data?.content as { title: string }).title).not.toContain("MUTABLE WORKING CONTENT");
    expect((row.data?.content as { questions: unknown[] }).questions).toHaveLength(1);
    expect(row.data?.answer_key).toBeNull();
    const downloaded = await admin.storage.from("derivatives").download(row.data!.storage_path as string);
    if (downloaded.error) throw downloaded.error;
    const archive = await JSZip.loadAsync(await downloaded.data.arrayBuffer());
    const documentXml = await archive.file("word/document.xml")!.async("string");
    expect(documentXml).not.toContain("Đáp án và giải thích");
  });

  it("consumes selected ready material and fails closed when it has no retrievable chunk", async () => {
    const seed = await seedVersion();
    const emptySourceId = await seedReadyMaterial(seed);
    const rejectedId = await seedOutput(seed, "quiz", {
      sourceDocumentIds: [emptySourceId],
      questionCount: 1,
      questionTypes: ["short_answer"],
      difficultyDistribution: { remember: 100, understand: 0, apply: 0, advanced: 0 },
      includeAnswerKey: true,
    });
    await expect(generateDerivative({ derivativeId: rejectedId })).rejects.toThrow("retrievable chunk");
    const rejected = await admin.from("derivative_outputs").select("status, error_code").eq("id", rejectedId).single();
    if (rejected.error) throw rejected.error;
    expect(rejected.data).toEqual({ status: "failed", error_code: "derivative_material_unavailable" });
  });

  it("fences a stale renderer and removes its uncommitted attempt object", async () => {
    const seed = await seedVersion();
    const id = await seedOutput(seed, "quiz", {
      sourceDocumentIds: [],
      questionCount: 1,
      questionTypes: ["short_answer"],
      difficultyDistribution: { remember: 100, understand: 0, apply: 0, advanced: 0 },
      includeAnswerKey: true,
    });
    let enteredPersistBarrier!: () => void;
    let releasePersistBarrier!: () => void;
    const entered = new Promise<void>((resolve) => { enteredPersistBarrier = resolve; });
    const release = new Promise<void>((resolve) => { releasePersistBarrier = resolve; });
    const stale = generateDerivative({ derivativeId: id }, {
      beforeReadyPersist: async () => {
        enteredPersistBarrier();
        await release;
      },
    });
    await entered;

    const listed = await admin.storage.from("derivatives").list(`${seed.organizationId}/${id}`);
    if (listed.error) throw listed.error;
    expect(listed.data).toHaveLength(1);
    const stalePath = `${seed.organizationId}/${id}/${listed.data[0]!.name}`;
    expect(isSafeDerivativeStoragePath(stalePath, seed.organizationId, id, "quiz")).toBe(true);

    await generateDerivative({ derivativeId: id });
    releasePersistBarrier();
    await expect(stale).rejects.toThrow("Derivative claim changed");

    const row = await admin.from("derivative_outputs").select("status, storage_path").eq("id", id).single();
    if (row.error) throw row.error;
    expect(row.data?.status).toBe("ready");
    expect(row.data?.storage_path).not.toBe(stalePath);
    const remaining = await admin.storage.from("derivatives").list(`${seed.organizationId}/${id}`);
    if (remaining.error) throw remaining.error;
    expect(remaining.data?.map((file) => file.name)).toEqual([row.data!.storage_path!.split("/").at(-1)]);
    if (row.data?.storage_path) storagePaths.push(row.data.storage_path as string);
  });

  it("reclaims a stale processing row and completes the same durable output", async () => {
    const seed = await seedVersion();
    const id = await seedOutput(seed, "worksheet");
    const processing = await admin.from("derivative_outputs").update({ status: "processing" }).eq("id", id);
    if (processing.error) throw processing.error;

    await generateDerivative({ derivativeId: id });

    const row = await admin.from("derivative_outputs").select("status, storage_path, content, answer_key, error_code").eq("id", id).single();
    if (row.error) throw row.error;
    expect(row.data).toMatchObject({
      status: "ready",
      error_code: null,
    });
    expect(isSafeDerivativeStoragePath(row.data.storage_path, seed.organizationId, id, "worksheet")).toBe(true);
    storagePaths.push(row.data.storage_path as string);
    expect(row.data.content).toBeTruthy();
    expect(row.data.answer_key).toBeTruthy();
  });

  it("renders a structured worksheet DOCX with section and answer-key page separation", async () => {
    const seed = await seedVersion();
    const id = await seedOutput(seed, "worksheet", {
      sourceDocumentIds: [],
      sectionCount: 2,
      grouping: "by_activity",
      taskCount: 8,
      difficulty: "advanced",
      includeAnswerKey: true,
    });

    await generateDerivative({ derivativeId: id });

    const row = await admin.from("derivative_outputs").select("status, storage_path, content, answer_key").eq("id", id).single();
    if (row.error) throw row.error;
    expect(row.data?.status).toBe("ready");
    const worksheet = row.data?.content as { sections: Array<{ tasks: Array<{ id: string; objectiveIds: string[] }> }> };
    expect(worksheet.sections).toHaveLength(2);
    expect(worksheet.sections.flatMap((section) => section.tasks).every((task) => task.objectiveIds.length > 0)).toBe(true);
    const downloaded = await admin.storage.from("derivatives").download(row.data!.storage_path as string);
    if (downloaded.error) throw downloaded.error;
    const archive = await JSZip.loadAsync(await downloaded.data.arrayBuffer());
    const documentXml = await archive.file("word/document.xml")!.async("string");
    expect(documentXml).toContain("Hướng dẫn");
    expect(documentXml).toContain("Đáp án phiếu bài tập");
    expect(documentXml).toContain("w:pageBreakBefore");
  });

  it("keeps worksheet content valid but omits the persisted and downloaded answer key when disabled", async () => {
    const seed = await seedVersion();
    const id = await seedOutput(seed, "worksheet", {
      sourceDocumentIds: [],
      sectionCount: 1,
      grouping: "single_section",
      taskCount: 3,
      difficulty: "basic",
      includeAnswerKey: false,
    });

    await generateDerivative({ derivativeId: id });

    const row = await admin.from("derivative_outputs").select("status, storage_path, content, answer_key").eq("id", id).single();
    if (row.error) throw row.error;
    expect(row.data?.status).toBe("ready");
    expect(row.data?.answer_key).toBeNull();
    expect((row.data?.content as { answerKey: unknown[] }).answerKey).not.toEqual([]);
    const downloaded = await admin.storage.from("derivatives").download(row.data!.storage_path as string);
    if (downloaded.error) throw downloaded.error;
    const archive = await JSZip.loadAsync(await downloaded.data.arrayBuffer());
    expect(await archive.file("word/document.xml")!.async("string")).not.toContain("Đáp án phiếu bài tập");
  });

  it("recovers a failed ready-persist attempt without reusing the shared Storage path", async () => {
    const seed = await seedVersion();
    const id = await seedOutput(seed, "quiz");
    const storagePath = `${seed.organizationId}/${id}.docx`;
    const bucket = await admin.storage.createBucket("derivatives", { public: false });
    if (bucket.error && !/already exists/i.test(bucket.error.message)) throw bucket.error;
    const partial = await admin.storage.from("derivatives").upload(storagePath, Buffer.from("partial"), { upsert: true, contentType: "application/octet-stream" });
    if (partial.error) throw partial.error;
    const failed = await admin.from("derivative_outputs").update({ status: "failed", error_code: "ready_persist_failed" }).eq("id", id);
    if (failed.error) throw failed.error;

    await generateDerivative({ derivativeId: id });

    const row = await admin.from("derivative_outputs").select("status, storage_path, content, answer_key, error_code").eq("id", id).single();
    if (row.error) throw row.error;
    expect(row.data).toMatchObject({ status: "ready", error_code: null });
    expect(isSafeDerivativeStoragePath(row.data.storage_path, seed.organizationId, id, "quiz")).toBe(true);
    expect(row.data.storage_path).not.toBe(storagePath);
    storagePaths.push(row.data.storage_path as string);
    const downloaded = await admin.storage.from("derivatives").download(row.data.storage_path as string);
    if (downloaded.error) throw downloaded.error;
    expect((await JSZip.loadAsync(await downloaded.data.arrayBuffer())).files["word/document.xml"]).toBeTruthy();
  });
});
