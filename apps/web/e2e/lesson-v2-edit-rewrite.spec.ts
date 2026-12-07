import path from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type Page } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { Queue } from "bullmq";
import { config as loadEnv } from "dotenv";
import IORedis from "ioredis";

import { E2E_ORGANIZATION_ID } from "./constants.js";
import { assertLocalSupabaseUrl } from "./local-fixture.js";
import {
  acquireLessonRewriteE2eQueueOwnership,
  cleanupLessonRewriteE2eResources,
  lessonRewriteE2eQueuePrefix,
} from "./lesson-rewrite-fixture.js";

const here = path.dirname(fileURLToPath(import.meta.url));
loadEnv({ path: path.resolve(here, "../.env.local") });

const EDITED_KNOWLEDGE = "Kiến thức đã lưu qua kiểm thử E2E.";
const EDITED_TRANSFER = "Giáo viên giao nhiệm vụ đã lưu qua kiểm thử E2E.";
const LESSON_REWRITE_QUEUE = "lesson.rewrite";

const initialContent = {
  schemaVersion: "lesson-plan-v2",
  metadata: {
    title: "Giáo án v2 E2E",
    grade: 1,
    subject: "Toán",
    durationMinutes: 40,
    periods: 1,
    educationLevel: "primary",
    textbookLabel: "Nguồn E2E local",
  },
  objectives: {
    knowledge: ["Nhận biết nội dung ban đầu."],
    competencies: {
      general: [{ name: "Tự học", text: "Chủ động hoàn thành nhiệm vụ." }],
      specific: [{ name: "Tư duy toán học", text: "Giải thích được cách làm." }],
    },
    qualities: [{ name: "Chăm chỉ", text: "Tích cực học tập." }],
  },
  materials: { teacher: ["Bảng phụ"], students: ["Vở ghi"] },
  activities: [{
    id: "activity-e2e-1",
    title: "Khởi động",
    phase: "khoi_dong",
    durationMinutes: 40,
    objective: ["Kết nối kiến thức nền."],
    content: ["Nội dung ban đầu của hoạt động."],
    product: ["Câu trả lời ngắn."],
    organization: {
      transfer: ["Giáo viên nêu nhiệm vụ ban đầu."],
      perform: ["Học sinh thực hiện nhiệm vụ."],
      report: ["Học sinh trình bày."],
      conclude: ["Giáo viên nhận xét."],
    },
    sourceRefs: [],
  }],
  citations: [],
  assumptions: ["Chỉ dùng dữ liệu local."],
} as const;

const frozenSourceSnapshot = {
  fixture: "lesson-v2-edit-rewrite",
  immutable: true,
  sourceIds: ["local-source-e2e"],
};

function localAdmin(): SupabaseClient {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error("Lesson rewrite E2E requires apps/web/.env.local with local Supabase variables");
  }
  assertLocalSupabaseUrl(supabaseUrl);
  return createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function assertLocalRedisUrl(value: string): void {
  const parsed = new URL(value);
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(parsed.hostname.toLowerCase())) {
    throw new Error(`Lesson rewrite E2E refuses non-local Redis host ${parsed.hostname}`);
  }
  if (parsed.pathname !== "/15") {
    throw new Error("Lesson rewrite E2E requires disposable local Redis database 15");
  }
}

async function required<T>(operation: PromiseLike<{ data: T | null; error: { message: string } | null }>, step: string): Promise<T> {
  const result = await operation;
  if (result.error || result.data === null) throw new Error(`${step}: ${result.error?.message ?? "missing data"}`);
  return result.data;
}

async function quotaNet(admin: SupabaseClient, userId: string, lessonPlanId: string): Promise<number> {
  return (await lessonQuotaEvents(admin, userId, lessonPlanId)).reduce((sum, event) => sum + Number(event.units), 0);
}

async function lessonQuotaEvents(admin: SupabaseClient, userId: string, lessonPlanId: string) {
  const events = await required(
    admin.from("quota_events")
      .select("id,event_type,units,idempotency_key")
      .eq("user_id", userId)
      .eq("resource_id", lessonPlanId)
      .eq("meter_key", "lesson_plan_ai"),
    "read lesson quota events",
  );
  return events as Array<{ id: string; event_type: "CONSUME" | "REFUND"; units: number; idempotency_key: string }>;
}

function quotaInteger(value: unknown, label: string): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) throw new Error(`invalid ${label} in local E2E quota fixture`);
  return parsed;
}

type LessonRewriteQuotaFixture = {
  bucketId: string;
  periodId: string;
  userId: string;
  baselineUsedUnits: number;
};

async function ensureLessonRewriteQuotaCapacity(admin: SupabaseClient, userId: string): Promise<LessonRewriteQuotaFixture> {
  const subscription = await required(
    admin.from("subscriptions")
      .select("id")
      .eq("team_id", E2E_ORGANIZATION_ID)
      .eq("owner_user_id", userId)
      .single(),
    "resolve exact local E2E subscription",
  ) as { id: string };
  const initialized = await admin.rpc("billing_initialize_subscription_period", { p_subscription_id: subscription.id });
  if (initialized.error || typeof initialized.data !== "string") {
    throw new Error(`initialize exact local E2E quota period: ${initialized.error?.message ?? "missing period id"}`);
  }
  const periodId = initialized.data;
  const bucket = await required(
    admin.from("quota_buckets")
      .select("id,subscription_period_id,meter_key,scope,user_id,limit_units,used_units")
      .eq("subscription_period_id", periodId)
      .eq("meter_key", "lesson_plan_ai")
      .eq("scope", "USER")
      .eq("user_id", userId)
      .single(),
    "resolve exact local E2E lesson quota bucket",
  ) as { id: string; subscription_period_id: string; meter_key: string; scope: string; user_id: string; limit_units: number; used_units: number };
  const targetLimit = Math.max(
    10,
    quotaInteger(bucket.limit_units, "quota limit"),
    quotaInteger(bucket.used_units, "quota usage") + 2,
  );
  const update = await admin.from("quota_buckets")
    .update({ limit_units: targetLimit })
    .eq("id", bucket.id)
    .eq("subscription_period_id", periodId)
    .eq("meter_key", "lesson_plan_ai")
    .eq("user_id", userId);
  if (update.error) throw new Error(`raise exact local E2E lesson quota bucket: ${update.error.message}`);
  const verified = await required(
    admin.from("quota_buckets")
      .select("id,subscription_period_id,meter_key,scope,user_id,limit_units,used_units")
      .eq("id", bucket.id)
      .eq("subscription_period_id", periodId)
      .eq("meter_key", "lesson_plan_ai")
      .eq("scope", "USER")
      .eq("user_id", userId)
      .single(),
    "verify exact local E2E lesson quota bucket",
  ) as typeof bucket;
  if (
    verified.id !== bucket.id
    || verified.subscription_period_id !== periodId
    || verified.meter_key !== "lesson_plan_ai"
    || verified.scope !== "USER"
    || verified.user_id !== userId
    || quotaInteger(verified.limit_units, "verified quota limit") !== targetLimit
  ) {
    throw new Error("exact local E2E lesson quota bucket verification mismatch");
  }
  return {
    bucketId: verified.id,
    periodId,
    userId,
    baselineUsedUnits: quotaInteger(verified.used_units, "verified quota usage"),
  };
}

async function exactLessonRewriteQuotaUsage(admin: SupabaseClient, fixture: LessonRewriteQuotaFixture): Promise<number> {
  const bucket = await required(
    admin.from("quota_buckets")
      .select("id,subscription_period_id,meter_key,scope,user_id,used_units")
      .eq("id", fixture.bucketId)
      .eq("subscription_period_id", fixture.periodId)
      .eq("meter_key", "lesson_plan_ai")
      .eq("scope", "USER")
      .eq("user_id", fixture.userId)
      .single(),
    "read exact local E2E lesson quota usage",
  ) as { id: string; subscription_period_id: string; meter_key: string; scope: string; user_id: string; used_units: number };
  if (
    bucket.id !== fixture.bucketId
    || bucket.subscription_period_id !== fixture.periodId
    || bucket.meter_key !== "lesson_plan_ai"
    || bucket.scope !== "USER"
    || bucket.user_id !== fixture.userId
  ) {
    throw new Error("exact local E2E lesson quota usage scope mismatch");
  }
  return quotaInteger(bucket.used_units, "exact quota usage");
}

async function lessonVersions(admin: SupabaseClient, lessonPlanId: string) {
  return await required(
    admin.from("lesson_plan_versions")
      .select("id,version_number,content,source_snapshot")
      .eq("lesson_plan_id", lessonPlanId)
      .order("version_number", { ascending: true }),
    "read lesson versions",
  ) as Array<{
    id: string;
    version_number: number;
    content: Record<string, unknown>;
    source_snapshot: Record<string, unknown>;
  }>;
}

async function openRewritePrompt(page: Page, instruction: string) {
  await page.getByRole("button", { name: "Nội dung chưa ổn? AI sửa lại" }).click();
  await page.getByRole("textbox", { name: "Bạn muốn AI sửa như thế nào?" }).fill(instruction);
}

test("v2 edit persists; fake rewrite versions once; revision conflict refunds", async ({ page }) => {
  test.setTimeout(180_000);
  if (process.env.AI_PROVIDER && process.env.AI_PROVIDER !== "fake") {
    throw new Error("Lesson rewrite E2E only permits AI_PROVIDER=fake");
  }

  const admin = localAdmin();
  const redisUrl = process.env.REDIS_URL ?? "redis://127.0.0.1:6379/15";
  assertLocalRedisUrl(redisUrl);
  const e2eRunId = process.env.E2E_RUN_ID;
  if (!e2eRunId) throw new Error("Lesson rewrite E2E requires one shared E2E_RUN_ID UUID for Playwright, web and worker");
  const expectedQueuePrefix = lessonRewriteE2eQueuePrefix(e2eRunId);
  const queuePrefix = process.env.BULLMQ_PREFIX;
  if (queuePrefix !== expectedQueuePrefix) {
    throw new Error(`Lesson rewrite E2E requires BULLMQ_PREFIX=${expectedQueuePrefix} for the shared E2E_RUN_ID`);
  }
  const redis = new IORedis(redisUrl, { maxRetriesPerRequest: null });
  const ownerToken = crypto.randomUUID();
  let ownership: Awaited<ReturnType<typeof acquireLessonRewriteE2eQueueOwnership>>;
  try {
    ownership = await acquireLessonRewriteE2eQueueOwnership({ e2eRunId, ownerToken, queuePrefix, redis });
  } catch (error) {
    let closeFailure: unknown;
    try {
      if (redis.status !== "end") await redis.quit();
    } catch (closeError) {
      closeFailure = closeError;
      redis.disconnect(false);
    }
    if (closeFailure) throw new AggregateError([error, closeFailure], "Lesson rewrite E2E ownership and Redis close both failed");
    throw error;
  }
  const rewriteQueue = new Queue(LESSON_REWRITE_QUEUE, {
    connection: redis,
    prefix: queuePrefix,
  });
  const lessonPlanId = crypto.randomUUID();
  const baseVersionId = crypto.randomUUID();
  let queuePaused = false;
  let testFailure: unknown;
  const rewritePosts: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname === `/api/lesson-plans/${lessonPlanId}/ai-rewrite`) {
      rewritePosts.push(request.url());
    }
  });

  try {
    const member = await required(
      admin.from("organization_members").select("user_id").eq("organization_id", E2E_ORGANIZATION_ID).limit(1).single(),
      "resolve local E2E teacher",
    ) as { user_id: string };
    const subject = await required(
      admin.from("subjects").select("id").limit(1).single(),
      "resolve seeded subject",
    ) as { id: string };
    const quotaFixture = await ensureLessonRewriteQuotaCapacity(admin, member.user_id);
    expect(await exactLessonRewriteQuotaUsage(admin, quotaFixture)).toBe(quotaFixture.baselineUsedUnits);

    await required(admin.from("lesson_plans").insert({
      id: lessonPlanId,
      organization_id: E2E_ORGANIZATION_ID,
      owner_user_id: member.user_id,
      title: initialContent.metadata.title,
      grade_id: 1,
      subject_id: subject.id,
      education_level_code: "primary",
      duration_minutes: 40,
      status: "ready",
      working_content: initialContent,
      working_schema_version: "lesson-plan-v2",
      working_revision: 0,
    }).select("id").single(), "seed local v2 lesson");
    await required(admin.from("lesson_plan_versions").insert({
      id: baseVersionId,
      lesson_plan_id: lessonPlanId,
      version_number: 1,
      content: initialContent,
      source_snapshot: frozenSourceSnapshot,
    }).select("id").single(), "seed immutable base version");
    await required(admin.from("lesson_plans").update({ current_version_id: baseVersionId }).eq("id", lessonPlanId).select("id").single(), "link base version");

    const quotaBeforeSuccess = await quotaNet(admin, member.user_id, lessonPlanId);
    const quotaEventsBeforeSuccess = await lessonQuotaEvents(admin, member.user_id, lessonPlanId);
    const versionsBeforeSuccess = await lessonVersions(admin, lessonPlanId);
    expect(versionsBeforeSuccess).toHaveLength(1);

    await page.goto(`/lessons/${lessonPlanId}`);
    await page.getByRole("button", { name: "Chỉnh sửa", exact: true }).click();
    await page.getByRole("textbox", { name: "Kiến thức 1" }).fill(EDITED_KNOWLEDGE);
    await page.getByRole("textbox", { name: "Chuyển giao nhiệm vụ" }).fill(EDITED_TRANSFER);
    await expect(page.getByText("Đã lưu", { exact: true })).toBeVisible({ timeout: 15_000 });

    await page.reload();
    await page.getByRole("button", { name: "Chỉnh sửa", exact: true }).click();
    await expect(page.getByRole("textbox", { name: "Kiến thức 1" })).toHaveValue(EDITED_KNOWLEDGE);
    await expect(page.getByRole("textbox", { name: "Chuyển giao nhiệm vụ" })).toHaveValue(EDITED_TRANSFER);
    await page.getByRole("button", { name: "Đọc giáo án", exact: true }).click();

    await rewriteQueue.pause();
    queuePaused = true;
    await openRewritePrompt(page, "Làm rõ nội dung khởi động nhưng giữ nguyên nguồn và cấu trúc.");
    const accepted = page.waitForResponse((response) => response.request().method() === "POST"
      && new URL(response.url()).pathname === `/api/lesson-plans/${lessonPlanId}/ai-rewrite`);
    await page.getByRole("button", { name: "AI tạo lại nội dung" }).click();
    expect((await accepted).status()).toBe(202);
    await expect(page.getByText("Đang chờ lượt…").first()).toBeVisible();
    // Completion intentionally reloads the editor so it reads the committed
    // canonical version. Register before releasing the worker; otherwise the
    // next interaction can race a detached pre-reload button.
    const completedReload = page.waitForEvent("load");
    await rewriteQueue.resume();
    queuePaused = false;

    await completedReload;
    await expect(page.getByText("Nội dung ban đầu của hoạt động. (AI đã chỉnh sửa)")).toBeVisible({ timeout: 90_000 });
    const versionsAfterSuccess = await lessonVersions(admin, lessonPlanId);
    expect(versionsAfterSuccess).toHaveLength(versionsBeforeSuccess.length + 1);
    expect(versionsAfterSuccess[0]!.content).toEqual(initialContent);
    expect(versionsAfterSuccess[0]!.source_snapshot).toEqual(frozenSourceSnapshot);
    expect(versionsAfterSuccess[1]!.source_snapshot).toEqual(frozenSourceSnapshot);
    expect(versionsAfterSuccess[1]!.content).toMatchObject({
      objectives: { knowledge: [EDITED_KNOWLEDGE] },
      activities: [{ organization: { transfer: [EDITED_TRANSFER] } }],
    });
    expect(await quotaNet(admin, member.user_id, lessonPlanId)).toBe(quotaBeforeSuccess + 1);
    const quotaEventsAfterSuccess = await lessonQuotaEvents(admin, member.user_id, lessonPlanId);
    const beforeSuccessEventIds = new Set(quotaEventsBeforeSuccess.map(({ id }) => id));
    const successEvents = quotaEventsAfterSuccess.filter(({ id }) => !beforeSuccessEventIds.has(id));
    expect(successEvents).toHaveLength(1);
    expect(successEvents[0]).toMatchObject({ event_type: "CONSUME", units: 1 });
    expect(await exactLessonRewriteQuotaUsage(admin, quotaFixture)).toBe(quotaFixture.baselineUsedUnits + 1);

    const beforeConflict = await required(
      admin.from("lesson_plans").select("working_content,working_revision,current_version_id").eq("id", lessonPlanId).single(),
      "read pre-conflict lesson",
    ) as { working_content: Record<string, unknown>; working_revision: number; current_version_id: string };
    const quotaBeforeConflict = await quotaNet(admin, member.user_id, lessonPlanId);
    const bucketUsedBeforeConflict = await exactLessonRewriteQuotaUsage(admin, quotaFixture);
    expect(bucketUsedBeforeConflict).toBe(quotaFixture.baselineUsedUnits + 1);
    const versionCountBeforeConflict = (await lessonVersions(admin, lessonPlanId)).length;

    await rewriteQueue.pause();
    queuePaused = true;
    await openRewritePrompt(page, "Thử một lần soạn lại sẽ bị xung đột revision.");
    const conflictAccepted = page.waitForResponse((response) => response.request().method() === "POST"
      && new URL(response.url()).pathname === `/api/lesson-plans/${lessonPlanId}/ai-rewrite`);
    await page.getByRole("button", { name: "AI tạo lại nội dung" }).click();
    expect((await conflictAccepted).status()).toBe(202);
    await expect(page.getByText("Đang chờ lượt…").first()).toBeVisible();

    await required(
      admin.from("lesson_plans")
        .update({ working_revision: beforeConflict.working_revision + 1 })
        .eq("id", lessonPlanId)
        .eq("working_revision", beforeConflict.working_revision)
        .select("id")
        .single(),
      "advance the revision before worker commit",
    );
    await rewriteQueue.resume();
    queuePaused = false;

    await expect(page.getByText(
      "Giáo án đã thay đổi. Vui lòng tải lại trang trước khi yêu cầu AI sửa lại.",
      { exact: true },
    )).toBeVisible({ timeout: 90_000 });
    const afterConflict = await required(
      admin.from("lesson_plans").select("working_content,current_version_id").eq("id", lessonPlanId).single(),
      "read post-conflict lesson",
    ) as { working_content: Record<string, unknown>; current_version_id: string };
    expect(afterConflict.working_content).toEqual(beforeConflict.working_content);
    expect(afterConflict.current_version_id).toBe(beforeConflict.current_version_id);
    expect((await lessonVersions(admin, lessonPlanId))).toHaveLength(versionCountBeforeConflict);
    expect(await quotaNet(admin, member.user_id, lessonPlanId)).toBe(quotaBeforeConflict);
    const quotaEventsAfterConflict = await lessonQuotaEvents(admin, member.user_id, lessonPlanId);
    const beforeConflictEventIds = new Set(quotaEventsAfterSuccess.map(({ id }) => id));
    const conflictEvents = quotaEventsAfterConflict.filter(({ id }) => !beforeConflictEventIds.has(id));
    expect(conflictEvents).toHaveLength(2);
    expect(conflictEvents.map(({ event_type }) => event_type).sort()).toEqual(["CONSUME", "REFUND"]);
    expect(conflictEvents.map(({ units }) => Number(units)).sort((left, right) => left - right)).toEqual([-1, 1]);
    expect(conflictEvents.reduce((sum, { units }) => sum + Number(units), 0)).toBe(0);
    expect(await exactLessonRewriteQuotaUsage(admin, quotaFixture)).toBe(bucketUsedBeforeConflict);
    expect(rewritePosts).toHaveLength(2);
  } catch (error) {
    testFailure = error;
  } finally {
    let cleanupFailure: unknown;
    try {
      await cleanupLessonRewriteE2eResources({
        admin,
        lessonPlanId,
        organizationId: E2E_ORGANIZATION_ID,
        ownership,
        queue: rewriteQueue,
        queueWasPaused: queuePaused,
        queuePrefix,
        redis,
        redisUrl,
      });
    } catch (error) {
      cleanupFailure = error;
    }
    if (testFailure && cleanupFailure) throw new AggregateError([testFailure, cleanupFailure], "Lesson rewrite E2E test and cleanup both failed");
    if (cleanupFailure) throw cleanupFailure;
    if (testFailure) throw testFailure;
  }
});
