import { z } from "zod";

/**
 * Stored shape of an AI Slide Canvas deck (`ai_slide_decks.document`).
 *
 * `html` is the worker-SANITIZED inner HTML of one 1280×720 slide: every
 * element that directly holds text carries `data-slot="tN"` (the unit the
 * teacher edits and the PowerPoint exporter turns into a text box), and
 * formulas stay as raw `\(...\)` — KaTeX runs when the deck is served, so an
 * edited formula re-renders without touching stored markup.
 */
export const AI_SLIDE_DECK_SCHEMA_VERSION = "ai-slide-deck-v1";
export const AI_SLIDE_DECK_MAX_SLIDES = 24;

const imageSchema = z.object({
  prompt: z.string().trim().min(1).max(600),
  aspect: z.enum(["square", "portrait", "landscape"]),
  storagePath: z.string().min(1).max(500).nullable(),
});

const slideSchema = z.object({
  id: z.string().regex(/^s[0-9]{1,4}$/u),
  html: z.string().min(1).max(60_000),
  notes: z.string().max(3000),
  image: imageSchema.nullable(),
});

export const aiSlideDeckDocumentV1Schema = z.object({
  schemaVersion: z.literal(AI_SLIDE_DECK_SCHEMA_VERSION),
  title: z.string().trim().min(1).max(300),
  themeCss: z.string().max(40_000),
  /** Smallest body text size (px on the 1280×720 stage) the runtime enforces — set from the lesson's grade (tiểu học 22, otherwise 20). Absent on older decks ⇒ 20. */
  minFontPx: z.number().int().min(14).max(32).optional(),
  /** One English art-style description shared by every illustration, appended to each image prompt so the deck reads as one set. Absent on older decks until the first AI edit fills it. */
  imageStyle: z.string().trim().min(1).max(600).optional(),
  slides: z.array(slideSchema).min(1).max(AI_SLIDE_DECK_MAX_SLIDES),
}).refine(
  (value) => new Set(value.slides.map((slide) => slide.id)).size === value.slides.length,
  { message: "Slide ids must be unique", path: ["slides"] },
);

export type AiSlideDeckImage = z.infer<typeof imageSchema>;
export type AiSlideDeckSlide = z.infer<typeof slideSchema>;
export type AiSlideDeckDocumentV1 = z.infer<typeof aiSlideDeckDocumentV1Schema>;

export function parseAiSlideDeckDocumentV1(input: unknown):
  | { ok: true; value: AiSlideDeckDocumentV1 }
  | { ok: false; errors: string[] } {
  const parsed = aiSlideDeckDocumentV1Schema.safeParse(input);
  if (parsed.success) return { ok: true, value: parsed.data };
  return { ok: false, errors: parsed.error.issues.map((issue) => `${issue.path.join("/")}: ${issue.message}`) };
}

/** Payload on `QUEUE.slideCanvas`. Edits carry the `revision` the web app moved to `updating`, so a stale job cannot overwrite a newer deck. */
export type AiSlideCanvasJobPayload =
  | { deckId: string; mode: "generate" }
  | { deckId: string; mode: "redesign" | "redraw"; slideId: string; instruction?: string; revision: number };
