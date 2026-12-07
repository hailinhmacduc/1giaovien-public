import { randomUUID } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  AI_SLIDE_DRAFT_V1_JSON_SCHEMA,
  AI_SLIDE_REDESIGN_V1_JSON_SCHEMA,
  AI_SLIDE_TASKS,
  createGateway,
  createImageGateway,
  InvalidModelOutputError,
  parseAiSlideDraftV1,
  parseAiSlideRedesignV1,
  type AIGateway,
  type AiSlideDraftV1,
  type AiSlideRedesignV1,
  type ImageGateway,
} from "@soanday/ai-contracts";
import {
  AI_SLIDE_DECK_SCHEMA_VERSION,
  parseAiSlideDeckDocumentV1,
  type AiSlideCanvasJobPayload,
  type AiSlideDeckDocumentV1,
  type AiSlideDeckSlide,
} from "@soanday/domain";
import { readSlotTexts, sanitizeAiSlideHtml, sanitizeThemeCss } from "@soanday/slide-render";

import { gatewayUsage, logAiUsage } from "../ai-usage.js";
import { createServiceSupabase } from "../supabase.js";

/**
 * AI Slide Canvas worker (`QUEUE.slideCanvas`).
 *
 * - `generate`: the `slide_designer` model writes the whole deck as HTML/CSS
 *   from the snapshotted source + the teacher's prompt; the HTML is
 *   allowlist-sanitized into text boxes; illustrations are drawn in parallel.
 * - `redesign`: one slide rewritten in the deck's own theme.
 * - `redraw`: one illustration regenerated; slide text untouched.
 *
 * A failed illustration never fails the deck — the slide simply has no
 * picture. A failed generation on the FINAL attempt marks the deck failed
 * and refunds the teacher's `slide_ai` unit; a failed edit only unlocks the
 * deck (edits are charged against a daily allowance, not the plan quota).
 */

export const AI_SLIDE_IMAGE_BUCKET = "ai-slide-images";
const MAX_SOURCE_CHARS = 60_000;
const MAX_IMAGES_PER_DECK = 8;
const IMAGE_CONCURRENCY = 4;
const IMAGE_ATTEMPTS = 2;

export interface AiSlideDeckRow {
  id: string;
  organizationId: string;
  ownerUserId: string;
  sourceKind: "lesson" | "upload";
  sourceText: string;
  prompt: string;
  title: string;
  status: string;
  document: unknown;
  revision: number;
  quotaSubscriptionId: string | null;
  errorCode?: string | null;
}

export interface AiSlideCanvasStore {
  /** `queued|generating` → `generating`; `null` when the deck is not (or no longer) generating. */
  claimGenerate(deckId: string, token: string): Promise<AiSlideDeckRow | null>;
  /** Row only while it is `updating` at exactly `revision` (the web app moved it there). */
  claimEdit(deckId: string, revision: number, token: string): Promise<AiSlideDeckRow | null>;
  saveReady(deckId: string, token: string, document: AiSlideDeckDocumentV1, revision: number): Promise<boolean>;
  /** `queued|generating` → `failed`; returns the row it failed, `null` when it was already settled. */
  markFailed(deckId: string, errorCode: string): Promise<AiSlideDeckRow | null>;
  /** `updating` → `ready` with an error code the studio can show. */
  releaseEdit(deckId: string, errorCode: string): Promise<void>;
  uploadImage(path: string, bytes: Uint8Array, mimeType: string): Promise<void>;
}

export interface AiSlideCanvasDependencies {
  store: AiSlideCanvasStore;
  gateway: AIGateway;
  imageGateway: ImageGateway | null;
  logUsage(row: AiSlideDeckRow, success: boolean, gateway: AIGateway): Promise<void>;
  refund(row: AiSlideDeckRow): Promise<void>;
  randomToken(): string;
}

export class AiSlideCanvasError extends Error {
  constructor(readonly code: string, options?: ErrorOptions) {
    super(code, options);
    this.name = "AiSlideCanvasError";
  }
}

function normalizeErrorCode(error: unknown): string {
  if (error instanceof AiSlideCanvasError) return error.code;
  if (error instanceof InvalidModelOutputError) return "invalid_ai_output";
  return "ai_unavailable";
}

const EXTENSION_BY_MIME: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };

function hasImageSlot(html: string): boolean {
  return /<img\b[^>]*\bdata-img\b/iu.test(html);
}

function slideTitle(slide: AiSlideDeckSlide | undefined): string {
  if (!slide) return "";
  return readSlotTexts(slide.html)[0]?.text.slice(0, 120) ?? "";
}

async function callWithOneRepair<T>(
  gateway: AIGateway,
  input: Record<string, unknown>,
  schema: object,
  parse: (value: unknown) => { ok: true; value: T } | { ok: false; errors: string[] },
): Promise<T> {
  const first = parse(await gateway.generateStructured("slide_designer", input, schema));
  if (first.ok) return first.value;
  const second = parse(await gateway.generateStructured("slide_designer", { ...input, repair: { errors: first.errors.slice(0, 20) } }, schema));
  if (second.ok) return second.value;
  throw new AiSlideCanvasError("invalid_ai_output");
}

function toSlide(id: string, draft: { html: string; notes: string; image: AiSlideRedesignV1["image"] }): AiSlideDeckSlide {
  const html = sanitizeAiSlideHtml(draft.html);
  const image = draft.image && hasImageSlot(html) ? { prompt: draft.image.prompt, aspect: draft.image.aspect, storagePath: null } : null;
  return { id, html: html || '<p data-slot="t1">…</p>', notes: draft.notes.trim().slice(0, 3000), image };
}

/**
 * Minimum body text size for the deck, from the lesson's grade: primary
 * pupils (lớp 1–5) read from the back of the room at 22px, others at 20px.
 * Lesson sources are the plan JSON (`metadata.grade` / `educationLevel`);
 * uploads are free text, so the first "lớp N" wins. Unknown ⇒ 20.
 */
export function minFontPxForSource(kind: "lesson" | "upload", text: string): number {
  const PRIMARY = 22;
  const DEFAULT = 20;
  let grade: number | null = null;
  let level: string | null = null;
  if (kind === "lesson") {
    try {
      const metadata = (JSON.parse(text) as { metadata?: { grade?: unknown; educationLevel?: unknown } }).metadata ?? {};
      if (typeof metadata.grade === "number") grade = metadata.grade;
      if (typeof metadata.educationLevel === "string") level = metadata.educationLevel;
    } catch {
      // Not JSON: fall through to the text scan below.
    }
  }
  if (grade === null) {
    const match = /l[ớơ]p\s*(\d{1,2})/iu.exec(text.normalize("NFC").slice(0, 5000));
    if (match) grade = Number(match[1]);
  }
  if (grade !== null && grade >= 1 && grade <= 5) return PRIMARY;
  if (grade === null && level === "primary") return PRIMARY;
  return DEFAULT;
}

function buildDocument(draft: AiSlideDraftV1, fallbackTitle: string): AiSlideDeckDocumentV1 {
  let images = 0;
  const slides = draft.slides.map((slide, index) => {
    const built = toSlide(`s${index + 1}`, slide);
    if (built.image) {
      images += 1;
      if (images > MAX_IMAGES_PER_DECK) {
        built.image = null;
        built.html = built.html.replace(/<img\b[^>]*\bdata-img\b[^>]*>/giu, "");
      }
    }
    return built;
  });
  return {
    schemaVersion: AI_SLIDE_DECK_SCHEMA_VERSION,
    title: draft.title.trim().slice(0, 300) || fallbackTitle,
    themeCss: sanitizeThemeCss(draft.theme.css),
    ...(draft.imageStyle ? { imageStyle: draft.imageStyle.slice(0, 600) } : {}),
    slides,
  };
}

/** The image prompt actually sent: the slide's subject plus the deck-wide art style, so every picture in a deck (and every redraw) comes out in one style. */
export function illustrationPrompt(subject: string, imageStyle: string | undefined): string {
  return imageStyle ? `${subject}. Art style (identical for every illustration in this set): ${imageStyle}. No text or letters in the picture.` : subject;
}

async function drawImage(
  deps: AiSlideCanvasDependencies,
  row: AiSlideDeckRow,
  slide: AiSlideDeckSlide,
  prompt: string,
): Promise<string | null> {
  if (!deps.imageGateway || !slide.image) return null;
  // Two attempts: on production both hops are behind Cloudflare and fail
  // intermittently (9router 522, Storage 525/"fetch failed" measured
  // 2026-09-24 on ~1 in 3 pictures); one retry recovers most of them.
  for (let attempt = 1; attempt <= IMAGE_ATTEMPTS; attempt += 1) {
    try {
      const out = await deps.imageGateway.generateImage(prompt, { aspect: slide.image.aspect });
      const suffix = randomUUID().replace(/-/gu, "").slice(0, 10);
      const path = `${row.organizationId}/${row.id}/${slide.id}-${suffix}.${EXTENSION_BY_MIME[out.mimeType] ?? "png"}`;
      await deps.store.uploadImage(path, out.bytes, out.mimeType);
      return path;
    } catch (error) {
      console.warn(`[ai-slide] illustration failed deck=${row.id} slide=${slide.id} attempt=${attempt}/${IMAGE_ATTEMPTS}: ${error instanceof Error ? error.message.slice(0, 160) : "unknown"}`);
    }
  }
  return null;
}

async function drawMissingImages(deps: AiSlideCanvasDependencies, row: AiSlideDeckRow, doc: AiSlideDeckDocumentV1): Promise<void> {
  const pending = doc.slides.filter((slide) => slide.image && slide.image.storagePath === null);
  let cursor = 0;
  const worker = async (): Promise<void> => {
    while (cursor < pending.length) {
      const slide = pending[cursor++]!;
      slide.image!.storagePath = await drawImage(deps, row, slide, illustrationPrompt(slide.image!.prompt, doc.imageStyle));
    }
  };
  await Promise.all(Array.from({ length: Math.min(IMAGE_CONCURRENCY, pending.length) }, worker));
}

async function generate(deckId: string, deps: AiSlideCanvasDependencies, isFinalAttempt: boolean): Promise<void> {
  const token = deps.randomToken();
  const row = await deps.store.claimGenerate(deckId, token);
  if (!row) return;
  try {
    const input = {
      task: AI_SLIDE_TASKS.design,
      title: row.title,
      teacherPrompt: row.prompt,
      source: { kind: row.sourceKind, text: row.sourceText.slice(0, MAX_SOURCE_CHARS) },
    };
    let draft: AiSlideDraftV1;
    try {
      draft = await callWithOneRepair(deps.gateway, input, AI_SLIDE_DRAFT_V1_JSON_SCHEMA, parseAiSlideDraftV1);
      await deps.logUsage(row, true, deps.gateway);
    } catch (error) {
      await deps.logUsage(row, false, deps.gateway);
      throw error;
    }
    const doc = { ...buildDocument(draft, row.title), minFontPx: minFontPxForSource(row.sourceKind, row.sourceText) };
    await drawMissingImages(deps, row, doc);
    const checked = parseAiSlideDeckDocumentV1(doc);
    if (!checked.ok) throw new AiSlideCanvasError("invalid_ai_output");
    await deps.store.saveReady(deckId, token, checked.value, row.revision + 1);
  } catch (error) {
    if (isFinalAttempt) {
      const failed = await deps.store.markFailed(deckId, normalizeErrorCode(error));
      if (failed) await deps.refund(failed);
    }
    throw error;
  }
}

async function edit(
  payload: Extract<AiSlideCanvasJobPayload, { mode: "redesign" | "redraw" }>,
  deps: AiSlideCanvasDependencies,
  isFinalAttempt: boolean,
): Promise<void> {
  const token = deps.randomToken();
  const row = await deps.store.claimEdit(payload.deckId, payload.revision, token);
  if (!row) return;
  try {
    const parsed = parseAiSlideDeckDocumentV1(row.document);
    if (!parsed.ok) {
      await deps.store.releaseEdit(payload.deckId, "deck_not_editable");
      return;
    }
    const doc = parsed.value;
    const index = doc.slides.findIndex((slide) => slide.id === payload.slideId);
    if (index === -1) {
      await deps.store.releaseEdit(payload.deckId, "slide_not_found");
      return;
    }
    const current = doc.slides[index]!;
    const instruction = payload.instruction?.trim() ?? "";
    let next: AiSlideDeckSlide;

    if (payload.mode === "redraw") {
      if (!current.image || !hasImageSlot(current.html)) {
        await deps.store.releaseEdit(payload.deckId, "slide_has_no_image");
        return;
      }
      const subject = instruction ? `${current.image.prompt}. ${instruction}` : current.image.prompt;
      const path = await drawImage(deps, row, current, illustrationPrompt(subject, doc.imageStyle));
      if (!path) {
        await deps.store.releaseEdit(payload.deckId, "illustration_failed");
        return;
      }
      next = { ...current, image: { ...current.image, storagePath: path } };
    } else {
      const input = {
        task: AI_SLIDE_TASKS.redesign,
        themeCss: doc.themeCss,
        currentSlide: current.html,
        neighbors: { previous: slideTitle(doc.slides[index - 1]), next: slideTitle(doc.slides[index + 1]) },
        instruction,
        source: row.sourceText.slice(0, MAX_SOURCE_CHARS / 2),
        imageStyle: doc.imageStyle ?? null,
        otherImages: doc.slides.filter((slide, i) => i !== index && slide.image).map((slide) => slide.image!.prompt).slice(0, 8),
      };
      let redesigned: AiSlideRedesignV1;
      try {
        redesigned = await callWithOneRepair(deps.gateway, input, AI_SLIDE_REDESIGN_V1_JSON_SCHEMA, parseAiSlideRedesignV1);
        await deps.logUsage(row, true, deps.gateway);
      } catch (error) {
        await deps.logUsage(row, false, deps.gateway);
        throw error;
      }
      next = toSlide(current.id, redesigned);
      // Older decks carry no imageStyle; the model reads it off the other pictures once and it is kept from then on.
      if (!doc.imageStyle && redesigned.imageStyle) doc.imageStyle = redesigned.imageStyle.slice(0, 600);
      if (next.image && current.image?.storagePath && current.image.prompt === next.image.prompt) {
        next.image.storagePath = current.image.storagePath;
      } else if (next.image) {
        next.image.storagePath = await drawImage(deps, row, next, illustrationPrompt(next.image.prompt, doc.imageStyle));
      }
    }

    const slides = doc.slides.map((slide, i) => (i === index ? next : slide));
    const checked = parseAiSlideDeckDocumentV1({ ...doc, slides });
    if (!checked.ok) throw new AiSlideCanvasError("invalid_ai_output");
    await deps.store.saveReady(payload.deckId, token, checked.value, row.revision + 1);
  } catch (error) {
    if (isFinalAttempt) await deps.store.releaseEdit(payload.deckId, normalizeErrorCode(error));
    throw error;
  }
}

export async function runAiSlideCanvasJob(
  payload: AiSlideCanvasJobPayload,
  deps: AiSlideCanvasDependencies = productionDependencies(),
  options: { isFinalAttempt?: boolean } = {},
): Promise<void> {
  const isFinalAttempt = options.isFinalAttempt ?? true;
  if (payload.mode === "generate") return generate(payload.deckId, deps, isFinalAttempt);
  return edit(payload, deps, isFinalAttempt);
}

// ---------------------------------------------------------------------------
// Production wiring (Supabase service role).
// ---------------------------------------------------------------------------

const ROW_COLUMNS = "id, organization_id, owner_user_id, source_kind, source_text, prompt, title, status, document, revision, quota_subscription_id, error_code";

function toRow(data: Record<string, unknown>): AiSlideDeckRow {
  return {
    id: data.id as string,
    organizationId: data.organization_id as string,
    ownerUserId: data.owner_user_id as string,
    sourceKind: data.source_kind as "lesson" | "upload",
    sourceText: data.source_text as string,
    prompt: (data.prompt as string | null) ?? "",
    title: data.title as string,
    status: data.status as string,
    document: data.document,
    revision: Number(data.revision ?? 0),
    quotaSubscriptionId: (data.quota_subscription_id as string | null) ?? null,
    errorCode: (data.error_code as string | null) ?? null,
  };
}

function throwIfError(error: { message?: string } | null): void {
  if (error) throw new Error(error.message ?? "ai_slide_database_error");
}

export function createAiSlideCanvasStore(db: SupabaseClient): AiSlideCanvasStore {
  return {
    async claimGenerate(deckId, token) {
      const { data, error } = await db.from("ai_slide_decks")
        .update({ status: "generating", processing_token: token, processing_started_at: new Date().toISOString(), error_code: null })
        .eq("id", deckId).in("status", ["queued", "generating"])
        .select(ROW_COLUMNS).maybeSingle();
      throwIfError(error);
      return data ? toRow(data) : null;
    },
    async claimEdit(deckId, revision, token) {
      const { data, error } = await db.from("ai_slide_decks")
        .update({ processing_token: token, processing_started_at: new Date().toISOString() })
        .eq("id", deckId).eq("status", "updating").eq("revision", revision)
        .select(ROW_COLUMNS).maybeSingle();
      throwIfError(error);
      return data ? toRow(data) : null;
    },
    async saveReady(deckId, token, document, revision) {
      const { data, error } = await db.from("ai_slide_decks")
        .update({ status: "ready", document, revision, error_code: null, processing_token: null, processing_started_at: null })
        .eq("id", deckId).eq("processing_token", token).in("status", ["generating", "updating"])
        .select("id").maybeSingle();
      throwIfError(error);
      return Boolean(data);
    },
    async markFailed(deckId, errorCode) {
      const { data, error } = await db.from("ai_slide_decks")
        .update({ status: "failed", error_code: errorCode, processing_token: null, processing_started_at: null })
        .eq("id", deckId).in("status", ["queued", "generating"])
        .select(ROW_COLUMNS).maybeSingle();
      throwIfError(error);
      return data ? toRow(data) : null;
    },
    async releaseEdit(deckId, errorCode) {
      const { error } = await db.from("ai_slide_decks")
        .update({ status: "ready", error_code: errorCode, processing_token: null, processing_started_at: null })
        .eq("id", deckId).eq("status", "updating");
      throwIfError(error);
    },
    async uploadImage(path, bytes, mimeType) {
      const { error } = await db.storage.from(AI_SLIDE_IMAGE_BUCKET).upload(path, Buffer.from(bytes), { contentType: mimeType, upsert: true });
      throwIfError(error);
    },
  };
}

/** Idempotency key shared with the web API's `consumeQuota` for the same deck. */
export function aiSlideQuotaKey(deckId: string): string {
  return `ai-slide:${deckId}`;
}

function productionDependencies(db: SupabaseClient = createServiceSupabase()): AiSlideCanvasDependencies {
  const provider = process.env.AI_PROVIDER ?? "fake";
  return {
    store: createAiSlideCanvasStore(db),
    gateway: createGateway(),
    imageGateway: createImageGateway(),
    async logUsage(row, success, gateway) {
      await logAiUsage(db, { organizationId: row.organizationId, userId: row.ownerUserId, provider, alias: "slide_designer", success, usage: gatewayUsage(gateway) });
    },
    async refund(row) {
      if (!row.quotaSubscriptionId) return;
      const { error } = await db.rpc("billing_refund_quota", {
        p_subscription_id: row.quotaSubscriptionId,
        p_user_id: row.ownerUserId,
        p_meter_key: "slide_ai",
        p_units: 1,
        p_idempotency_key: aiSlideQuotaKey(row.id),
        p_resource_id: null,
      });
      if (error) console.error(`[ai-slide] quota refund failed deck=${row.id}: ${error.message}`);
    },
    randomToken: () => randomUUID(),
  };
}
