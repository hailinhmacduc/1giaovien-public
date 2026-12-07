import "server-only";

import { randomUUID } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import type IORedis from "ioredis";
import { z } from "zod";
import { createRedisConnection, parseAiSlideDeckDocumentV1, QUEUE, type AiSlideCanvasJobPayload, type AiSlideDeckDocumentV1 } from "@soanday/domain";
import { readSlotTexts, renderAiDeckHtml, replaceSlotText } from "@soanday/slide-render";

import { BillingError, billingErrorResponse, toBillingError } from "../billing/errors.js";
import { assertEntitlement, consumeQuota, refundQuota } from "../billing/service.js";
import { getQueue } from "../queue.js";
import { createServiceSupabase } from "../supabase/service.js";

/**
 * AI Slide Canvas — web boundary. The teacher picks a source (one of their
 * lesson plans, or an uploaded file already extracted by `slide.intake`),
 * types one prompt, and the worker (`apps/worker/src/jobs/ai-slide-canvas.ts`)
 * designs the whole deck. Reads of a teacher's own deck go through the
 * RLS-bound session client; every write uses the service client and is
 * explicitly scoped to `owner_user_id`.
 */

export const AI_SLIDE_DAILY_LIMIT = 10;
export const AI_SLIDE_EDIT_DAILY_LIMIT = 40;
export const AI_SLIDE_IMAGE_BUCKET = "ai-slide-images";
const STALE_UPDATING_MS = 10 * 60 * 1000;
const MAX_SOURCE_TEXT = 200_000;

export type AiSlideErrorCode =
  | "invalid_input"
  | "source_not_found"
  | "source_empty"
  | "daily_limit_reached"
  | "billing"
  | "enqueue_failed"
  | "not_found"
  | "deck_busy"
  | "deck_not_editable"
  | "stale_revision"
  | "slide_not_found"
  | "slot_not_found"
  | "slide_has_no_image"
  | "internal_error";

export class AiSlideServiceError extends Error {
  constructor(
    readonly code: AiSlideErrorCode,
    readonly status: number,
    readonly detail?: { issues?: string[]; billing?: BillingError },
    options?: ErrorOptions,
  ) {
    super(code, options);
    this.name = "AiSlideServiceError";
  }
}

// ---------------------------------------------------------------------------
// Daily allowances (Vietnam-time day key, 36 h TTL on first increment).
// ---------------------------------------------------------------------------

let allowanceRedis: IORedis | undefined;

async function consumeDaily(prefix: string, limit: number, userId: string): Promise<{ allowed: boolean }> {
  const redis = (allowanceRedis ??= createRedisConnection());
  const day = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const key = `${prefix}:${userId}:${day}`;
  const used = await redis.incr(key);
  if (used === 1) await redis.expire(key, 36 * 60 * 60);
  return { allowed: used <= limit };
}

export const consumeAiSlideAllowance = (userId: string) => consumeDaily("ai-slide", AI_SLIDE_DAILY_LIMIT, userId);
export const consumeAiSlideEditAllowance = (userId: string) => consumeDaily("ai-slide-edit", AI_SLIDE_EDIT_DAILY_LIMIT, userId);

// ---------------------------------------------------------------------------
// Billing seam (plan entitlement + the `slide_ai` monthly quota).
// ---------------------------------------------------------------------------

export interface AiSlideBilling {
  assert(serviceDb: SupabaseClient, userId: string): Promise<{ subscriptionId: string }>;
  consume(args: { serviceDb: SupabaseClient; userId: string; subscriptionId: string; key: string }): Promise<void>;
  refund(args: { serviceDb: SupabaseClient; userId: string; subscriptionId: string; key: string }): Promise<void>;
}

const planBilling: AiSlideBilling = {
  async assert(serviceDb, userId) {
    const entitlement = await assertEntitlement(serviceDb, { userId, featureKey: "slide.create_ai" });
    return { subscriptionId: entitlement.subscription.id };
  },
  async consume({ serviceDb, userId, subscriptionId, key }) {
    const result = await consumeQuota(serviceDb, { subscriptionId, userId, meterKey: "slide_ai", idempotencyKey: key });
    if (result.ok === false) throw new BillingError("QUOTA_EXHAUSTED", "Bạn đã dùng hết lượt tạo slide của gói trong tháng này.");
  },
  async refund({ serviceDb, userId, subscriptionId, key }) {
    await refundQuota(serviceDb, { subscriptionId, userId, meterKey: "slide_ai", idempotencyKey: key });
  },
};

export function aiSlideQuotaKey(deckId: string): string {
  return `ai-slide:${deckId}`;
}

export interface AiSlideServiceDeps {
  serviceDb?: SupabaseClient;
  billing?: AiSlideBilling;
  allowance?: (userId: string) => Promise<{ allowed: boolean }>;
  queue?: typeof getQueue;
  newId?: () => string;
}

// ---------------------------------------------------------------------------
// POST /api/ai-slides
// ---------------------------------------------------------------------------

const createBodySchema = z.object({
  source: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("lesson"), versionId: z.string().uuid() }).strict(),
    z.object({ kind: z.literal("upload"), intakeId: z.string().uuid() }).strict(),
  ]),
  prompt: z.string().max(2000).optional().default(""),
}).strict();

function issues(error: z.ZodError): string[] {
  return error.issues.map((issue) => `${issue.path.join("/")}: ${issue.message}`);
}

interface ResolvedSource {
  organizationId: string;
  title: string;
  text: string;
  lessonPlanVersionId: string | null;
  slideIntakeId: string | null;
}

async function resolveSource(
  sessionDb: SupabaseClient,
  serviceDb: SupabaseClient,
  userId: string,
  source: z.infer<typeof createBodySchema>["source"],
): Promise<ResolvedSource> {
  if (source.kind === "lesson") {
    // RLS-bound: a version of another organization's lesson reads back null.
    const { data: version, error } = await sessionDb
      .from("lesson_plan_versions").select("id, lesson_plan_id, content").eq("id", source.versionId).maybeSingle();
    if (error) throw new AiSlideServiceError("internal_error", 500, undefined, { cause: error });
    if (!version) throw new AiSlideServiceError("source_not_found", 404);
    const { data: lesson, error: lessonError } = await sessionDb
      .from("lesson_plans").select("organization_id, title").eq("id", version.lesson_plan_id as string).maybeSingle();
    if (lessonError) throw new AiSlideServiceError("internal_error", 500, undefined, { cause: lessonError });
    if (!lesson) throw new AiSlideServiceError("source_not_found", 404);
    const text = JSON.stringify(version.content ?? {});
    if (text.length < 3) throw new AiSlideServiceError("source_empty", 422);
    return {
      organizationId: lesson.organization_id as string,
      title: ((lesson.title as string | null) ?? "").trim() || "Bài giảng",
      text: text.slice(0, MAX_SOURCE_TEXT),
      lessonPlanVersionId: source.versionId,
      slideIntakeId: null,
    };
  }
  const { data: intake, error } = await serviceDb
    .from("slide_intakes")
    .select("id, organization_id, status, extracted_text, analysis, filename, expires_at")
    .eq("id", source.intakeId)
    .eq("owner_user_id", userId)
    .in("status", ["ready", "finalized"])
    .maybeSingle();
  if (error) throw new AiSlideServiceError("internal_error", 500, undefined, { cause: error });
  if (!intake || new Date(intake.expires_at as string).getTime() <= Date.now()) throw new AiSlideServiceError("source_not_found", 404);
  const text = ((intake.extracted_text as string | null) ?? "").trim();
  if (!text) throw new AiSlideServiceError("source_empty", 422);
  const analysisTitle = (intake.analysis as { title?: unknown } | null)?.title;
  const fileTitle = ((intake.filename as string | null) ?? "").replace(/\.[a-z0-9]+$/iu, "").trim();
  return {
    organizationId: intake.organization_id as string,
    title: (typeof analysisTitle === "string" && analysisTitle.trim()) || fileTitle || "Bài giảng",
    text: text.slice(0, MAX_SOURCE_TEXT),
    lessonPlanVersionId: null,
    slideIntakeId: source.intakeId,
  };
}

export async function createAiSlideDeck(args: {
  sessionDb: SupabaseClient;
  userId: string;
  body: unknown;
  deps?: AiSlideServiceDeps;
}): Promise<{ deckId: string; status: string }> {
  const parsed = createBodySchema.safeParse(args.body);
  if (!parsed.success) throw new AiSlideServiceError("invalid_input", 400, { issues: issues(parsed.error) });
  const deps = args.deps ?? {};
  const serviceDb = deps.serviceDb ?? createServiceSupabase();
  const billing = deps.billing ?? planBilling;

  const source = await resolveSource(args.sessionDb, serviceDb, args.userId, parsed.data.source);

  const allowance = await (deps.allowance ?? consumeAiSlideAllowance)(args.userId);
  if (!allowance.allowed) throw new AiSlideServiceError("daily_limit_reached", 429);

  const deckId = (deps.newId ?? randomUUID)();
  const quotaKey = aiSlideQuotaKey(deckId);
  let subscriptionId: string;
  try {
    ({ subscriptionId } = await billing.assert(serviceDb, args.userId));
    await billing.consume({ serviceDb, userId: args.userId, subscriptionId, key: quotaKey });
  } catch (error) {
    throw new AiSlideServiceError("billing", toBillingError(error).status, { billing: toBillingError(error) }, { cause: error });
  }
  const refund = () => billing.refund({ serviceDb, userId: args.userId, subscriptionId, key: quotaKey })
    .catch((refundError) => console.error("ai-slide quota refund failed", { name: refundError instanceof Error ? refundError.name : "unknown" }));

  const insert = await serviceDb.from("ai_slide_decks").insert({
    id: deckId,
    organization_id: source.organizationId,
    owner_user_id: args.userId,
    source_kind: parsed.data.source.kind,
    lesson_plan_version_id: source.lessonPlanVersionId,
    slide_intake_id: source.slideIntakeId,
    source_text: source.text,
    prompt: parsed.data.prompt.trim(),
    title: source.title.slice(0, 300),
    status: "queued",
    quota_subscription_id: subscriptionId,
  }).select("id, status").maybeSingle();
  if (insert.error || !insert.data) {
    await refund();
    throw new AiSlideServiceError("internal_error", 500, undefined, { cause: insert.error ?? undefined });
  }

  const payload: AiSlideCanvasJobPayload = { deckId, mode: "generate" };
  try {
    await (deps.queue ?? getQueue)(QUEUE.slideCanvas).add(QUEUE.slideCanvas, payload, {
      jobId: `ai-slide-${deckId}-generate`,
      attempts: 2,
      backoff: { type: "exponential", delay: 5_000 },
      removeOnComplete: { age: 24 * 60 * 60, count: 1000 },
      removeOnFail: { age: 7 * 24 * 60 * 60 },
    });
  } catch (error) {
    await refund();
    await serviceDb.from("ai_slide_decks").update({ status: "failed", error_code: "enqueue_failed" }).eq("id", deckId).eq("owner_user_id", args.userId);
    throw new AiSlideServiceError("enqueue_failed", 503, undefined, { cause: error });
  }
  return { deckId, status: "queued" };
}

// ---------------------------------------------------------------------------
// Stale-deck recovery. A worker killed mid-job (e.g. by a deploy) can leave a
// deck `generating` or `updating` with no job left to finish it. Run on every
// list/detail read of the teacher's own decks: generation stuck > 15 min →
// `failed` + quota refund; edit stuck > 10 min → back to `ready`. Each update
// is conditioned on the exact `updated_at` observed, so a worker that finishes
// in between wins and nothing is refunded twice.
// ---------------------------------------------------------------------------

const STALE_GENERATION_MS = 15 * 60 * 1000;

export async function recoverStaleAiSlideDecks(args: {
  serviceDb?: SupabaseClient;
  userId: string;
  billing?: AiSlideBilling;
  now?: Date;
}): Promise<void> {
  const serviceDb = args.serviceDb ?? createServiceSupabase();
  const billing = args.billing ?? planBilling;
  const now = (args.now ?? new Date()).getTime();
  const { data, error } = await serviceDb
    .from("ai_slide_decks").select("id, status, updated_at, quota_subscription_id")
    .eq("owner_user_id", args.userId).in("status", ["queued", "generating", "updating"]);
  if (error || !Array.isArray(data)) return;
  for (const row of data as Array<{ id: string; status: string; updated_at: string; quota_subscription_id: string | null }>) {
    const age = now - new Date(row.updated_at).getTime();
    if ((row.status === "queued" || row.status === "generating") && age > STALE_GENERATION_MS) {
      const { data: failed } = await serviceDb
        .from("ai_slide_decks").update({ status: "failed", error_code: "generation_timed_out", processing_token: null, processing_started_at: null })
        .eq("id", row.id).eq("owner_user_id", args.userId).eq("status", row.status).eq("updated_at", row.updated_at)
        .select("id").maybeSingle();
      if (failed && row.quota_subscription_id) {
        await billing.refund({ serviceDb, userId: args.userId, subscriptionId: row.quota_subscription_id, key: aiSlideQuotaKey(row.id) })
          .catch(() => console.error("ai-slide stale refund failed", { deckId: row.id }));
      }
    } else if (row.status === "updating" && age > STALE_UPDATING_MS) {
      await serviceDb
        .from("ai_slide_decks").update({ status: "ready", error_code: "edit_timed_out", processing_token: null, processing_started_at: null })
        .eq("id", row.id).eq("owner_user_id", args.userId).eq("status", "updating").eq("updated_at", row.updated_at)
        .select("id").maybeSingle();
    }
  }
}

// ---------------------------------------------------------------------------
// GET /api/ai-slides, GET/DELETE /api/ai-slides/:id
// ---------------------------------------------------------------------------

export interface AiSlideListItem {
  id: string;
  title: string;
  status: string;
  errorCode: string | null;
  createdAt: string;
}

export async function listAiSlideDecks(sessionDb: SupabaseClient): Promise<AiSlideListItem[]> {
  const { data, error } = await sessionDb
    .from("ai_slide_decks").select("id, title, status, error_code, created_at").order("created_at", { ascending: false }).limit(20);
  if (error) throw new AiSlideServiceError("internal_error", 500, undefined, { cause: error });
  return (data ?? []).map((row) => ({
    id: row.id as string,
    title: row.title as string,
    status: row.status as string,
    errorCode: (row.error_code as string | null) ?? null,
    createdAt: row.created_at as string,
  }));
}

export interface AiSlideDeckDto {
  id: string;
  title: string;
  status: string;
  errorCode: string | null;
  revision: number;
  prompt: string;
  createdAt: string | null;
  slides: Array<{ id: string; title: string; texts: Array<{ slot: string; text: string }>; hasImage: boolean; imageReady: boolean }>;
}

export async function getAiSlideDeck(sessionDb: SupabaseClient, deckId: string): Promise<AiSlideDeckDto> {
  const { data, error } = await sessionDb
    .from("ai_slide_decks").select("id, title, status, error_code, revision, prompt, document, created_at").eq("id", deckId).maybeSingle();
  if (error) throw new AiSlideServiceError("internal_error", 500, undefined, { cause: error });
  if (!data) throw new AiSlideServiceError("not_found", 404);
  const parsed = data.document ? parseAiSlideDeckDocumentV1(data.document) : null;
  const slides = parsed?.ok
    ? parsed.value.slides.map((slide) => {
      const texts = readSlotTexts(slide.html);
      return {
        id: slide.id,
        title: texts[0]?.text.slice(0, 120) ?? "",
        texts,
        hasImage: slide.image !== null,
        imageReady: Boolean(slide.image?.storagePath),
      };
    })
    : [];
  return {
    id: data.id as string,
    title: (parsed?.ok ? parsed.value.title : null) ?? (data.title as string),
    status: data.status as string,
    errorCode: (data.error_code as string | null) ?? null,
    revision: Number(data.revision ?? 0),
    prompt: (data.prompt as string | null) ?? "",
    createdAt: (data.created_at as string | null) ?? null,
    slides,
  };
}

export async function deleteAiSlideDeck(sessionDb: SupabaseClient, deckId: string, deps: AiSlideServiceDeps = {}): Promise<void> {
  const { data, error } = await sessionDb.from("ai_slide_decks").select("id, document").eq("id", deckId).maybeSingle();
  if (error) throw new AiSlideServiceError("internal_error", 500, undefined, { cause: error });
  if (!data) throw new AiSlideServiceError("not_found", 404);
  const { error: deleteError } = await sessionDb.from("ai_slide_decks").delete().eq("id", deckId);
  if (deleteError) throw new AiSlideServiceError("internal_error", 500, undefined, { cause: deleteError });
  const parsed = data.document ? parseAiSlideDeckDocumentV1(data.document) : null;
  const paths = parsed?.ok ? parsed.value.slides.flatMap((slide) => (slide.image?.storagePath ? [slide.image.storagePath] : [])) : [];
  if (paths.length) {
    const serviceDb = deps.serviceDb ?? createServiceSupabase();
    const { error: removeError } = await serviceDb.storage.from(AI_SLIDE_IMAGE_BUCKET).remove(paths);
    if (removeError) console.error("ai-slide image cleanup failed", { deckId });
  }
}

// ---------------------------------------------------------------------------
// PATCH /api/ai-slides/:id/slides/:slideId
// ---------------------------------------------------------------------------

const editBodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("text"), revision: z.number().int().min(0), slot: z.string().regex(/^t[0-9]{1,4}$/u), text: z.string().max(2000) }).strict(),
  // Several boxes of ONE slide at once — what "Lưu thay đổi" sends after
  // editing directly on the slide, so the deck's revision moves only once.
  z.object({
    action: z.literal("texts"),
    revision: z.number().int().min(0),
    edits: z.array(z.object({ slot: z.string().regex(/^t[0-9]{1,4}$/u), text: z.string().max(2000) }).strict()).min(1).max(60),
  }).strict(),
  z.object({ action: z.enum(["redesign", "redraw"]), revision: z.number().int().min(0), instruction: z.string().trim().max(500).optional() }).strict(),
]);

export async function editAiSlide(args: {
  userId: string;
  deckId: string;
  slideId: string;
  body: unknown;
  deps?: AiSlideServiceDeps & { editAllowance?: (userId: string) => Promise<{ allowed: boolean }> };
}): Promise<{ status: string; revision: number }> {
  const parsed = editBodySchema.safeParse(args.body);
  if (!parsed.success) throw new AiSlideServiceError("invalid_input", 400, { issues: issues(parsed.error) });
  const body = parsed.data;
  const deps = args.deps ?? {};
  const serviceDb = deps.serviceDb ?? createServiceSupabase();

  const { data: row, error } = await serviceDb
    .from("ai_slide_decks").select("id, status, revision, document, updated_at")
    .eq("id", args.deckId).eq("owner_user_id", args.userId).maybeSingle();
  if (error) throw new AiSlideServiceError("internal_error", 500, undefined, { cause: error });
  if (!row) throw new AiSlideServiceError("not_found", 404);

  const staleUpdating = row.status === "updating" && Date.now() - new Date(row.updated_at as string).getTime() > STALE_UPDATING_MS;
  if (row.status !== "ready" && !(body.action !== "text" && staleUpdating)) {
    throw new AiSlideServiceError(row.status === "updating" || row.status === "generating" || row.status === "queued" ? "deck_busy" : "deck_not_editable", 409);
  }
  const revision = Number(row.revision ?? 0);
  if (revision !== body.revision) throw new AiSlideServiceError("stale_revision", 409);
  const parsedDoc = parseAiSlideDeckDocumentV1(row.document);
  if (!parsedDoc.ok) throw new AiSlideServiceError("deck_not_editable", 409);
  const doc: AiSlideDeckDocumentV1 = parsedDoc.value;
  const index = doc.slides.findIndex((slide) => slide.id === args.slideId);
  if (index === -1) throw new AiSlideServiceError("slide_not_found", 404);

  if (body.action === "text" || body.action === "texts") {
    const edits = body.action === "text" ? [{ slot: body.slot, text: body.text }] : body.edits;
    let html: string = doc.slides[index]!.html;
    for (const edit of edits) {
      const next = replaceSlotText(html, edit.slot, edit.text);
      if (next === null) throw new AiSlideServiceError("slot_not_found", 404);
      html = next;
    }
    const document = { ...doc, slides: doc.slides.map((slide, i) => (i === index ? { ...slide, html } : slide)) };
    const { data: saved, error: saveError } = await serviceDb
      .from("ai_slide_decks").update({ document, revision: revision + 1, error_code: null })
      .eq("id", args.deckId).eq("owner_user_id", args.userId).eq("revision", revision).eq("status", "ready")
      .select("revision").maybeSingle();
    if (saveError) throw new AiSlideServiceError("internal_error", 500, undefined, { cause: saveError });
    if (!saved) throw new AiSlideServiceError("stale_revision", 409);
    return { status: "ready", revision: Number(saved.revision) };
  }

  if (body.action === "redraw" && !doc.slides[index]!.image) throw new AiSlideServiceError("slide_has_no_image", 409);
  const allowance = await (deps.editAllowance ?? deps.allowance ?? consumeAiSlideEditAllowance)(args.userId);
  if (!allowance.allowed) throw new AiSlideServiceError("daily_limit_reached", 429);

  const { data: locked, error: lockError } = await serviceDb
    .from("ai_slide_decks").update({ status: "updating", error_code: null })
    .eq("id", args.deckId).eq("owner_user_id", args.userId).eq("revision", revision).in("status", ["ready", "updating"])
    .select("id").maybeSingle();
  if (lockError) throw new AiSlideServiceError("internal_error", 500, undefined, { cause: lockError });
  if (!locked) throw new AiSlideServiceError("deck_busy", 409);

  const payload: AiSlideCanvasJobPayload = {
    deckId: args.deckId,
    mode: body.action,
    slideId: args.slideId,
    ...(body.instruction ? { instruction: body.instruction } : {}),
    revision,
  };
  try {
    await (deps.queue ?? getQueue)(QUEUE.slideCanvas).add(QUEUE.slideCanvas, payload, {
      // A random suffix: a failed edit returns the deck to `ready` at the SAME
      // revision, and BullMQ silently ignores an add whose jobId it still
      // remembers — without the suffix the teacher's retry would never run
      // and the deck would sit in `updating` forever.
      jobId: `ai-slide-${args.deckId}-${body.action}-${revision}-${randomUUID().replace(/-/gu, "").slice(0, 12)}`,
      attempts: 2,
      backoff: { type: "exponential", delay: 3_000 },
      removeOnComplete: { age: 24 * 60 * 60, count: 1000 },
      removeOnFail: { age: 7 * 24 * 60 * 60 },
    });
  } catch (error) {
    await serviceDb.from("ai_slide_decks").update({ status: "ready", error_code: "enqueue_failed" }).eq("id", args.deckId).eq("owner_user_id", args.userId).eq("status", "updating");
    throw new AiSlideServiceError("enqueue_failed", 503, undefined, { cause: error });
  }
  return { status: "updating", revision };
}

// ---------------------------------------------------------------------------
// GET /api/ai-slides/:id/render — assembled deck HTML.
// ---------------------------------------------------------------------------

const MIME_BY_EXTENSION: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" };

export type AiSlideRenderResult = { status: "not_found" } | { status: "not_ready" } | { status: "ready"; html: string; title: string };

/**
 * Reads the deck through the RLS-bound session client FIRST (ownership), and
 * only then downloads its illustrations with the service client — Storage
 * access never decides who may see a deck.
 */
export async function resolveAiSlideDeckHtml(
  sessionDb: SupabaseClient,
  serviceDb: SupabaseClient,
  deckId: string,
  opts: { nonce?: string } = {},
): Promise<AiSlideRenderResult> {
  const { data, error } = await sessionDb.from("ai_slide_decks").select("id, document").eq("id", deckId).maybeSingle();
  if (error) throw error;
  if (!data) return { status: "not_found" };
  const parsed = data.document ? parseAiSlideDeckDocumentV1(data.document) : null;
  if (!parsed?.ok) return { status: "not_ready" };
  const doc = parsed.value;
  const images: Record<string, string> = {};
  await Promise.all(doc.slides.map(async (slide) => {
    const path = slide.image?.storagePath;
    if (!path) return;
    const { data: blob, error: downloadError } = await serviceDb.storage.from(AI_SLIDE_IMAGE_BUCKET).download(path);
    if (downloadError || !blob) return;
    const extension = path.split(".").pop()?.toLowerCase() ?? "png";
    const mime = MIME_BY_EXTENSION[extension] ?? "image/png";
    images[slide.id] = `data:${mime};base64,${Buffer.from(await blob.arrayBuffer()).toString("base64")}`;
  }));
  return { status: "ready", html: renderAiDeckHtml(doc, { images, nonce: opts.nonce }), title: doc.title };
}

/**
 * Strict CSP for model-written HTML: opaque-origin sandbox, no network except
 * Google Fonts, images only as data/blob URIs, and scripts ONLY with this
 * request's nonce — the runtime/bridges we inject carry it; anything that
 * slipped into the model's markup does not, so it cannot run.
 */
export function aiSlideRenderCsp(nonce: string): string {
  return `sandbox allow-scripts; default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src data: https://fonts.gstatic.com; img-src data: blob:; frame-ancestors 'self'`;
}

/** Maps service errors to HTTP. Billing failures keep the billing error body the rest of the app already understands. */
export function aiSlideErrorResponse(error: unknown): Response {
  if (error instanceof AiSlideServiceError) {
    if (error.code === "billing" && error.detail?.billing) {
      return NextResponse.json(billingErrorResponse(error.detail.billing), { status: error.status });
    }
    return NextResponse.json({ error: error.code, ...(error.detail?.issues ? { issues: error.detail.issues } : {}) }, { status: error.status });
  }
  console.error("ai-slide route failed", { name: error instanceof Error ? error.name : "unknown" });
  return NextResponse.json({ error: "internal_error" }, { status: 500 });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export function parseDeckId(id: string): string | null {
  return UUID.test(id) ? id.toLowerCase() : null;
}
