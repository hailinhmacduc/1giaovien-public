import type { PexelsPhotoRef, PreschoolDraft } from "@soanday/ai-contracts";
import { downloadPexelsJpeg, searchPexelsPhotos, toPexelsPhotoRef } from "@soanday/domain";

const MAX_PHOTOS = 5;
const CONCURRENCY = 3;
const DEFAULT_BUDGET_MS = 25_000;

export interface AttachPhotosContext {
  userId: string;
  apiKey: string | undefined;
  upload: (path: string, bytes: Uint8Array) => Promise<boolean>;
  fetch?: typeof fetch;
  budgetMs?: number;
  now?: () => number;
}

type Slot = { target: "cover" } | { target: "step"; index: number };

/**
 * Gives empty cover/step visuals a real Pexels photo when the writer supplied a
 * search query. Every failure leaves the slot empty: photos must never cost a
 * teacher their generated plan.
 */
export async function attachPexelsPhotos(draft: PreschoolDraft, ctx: AttachPhotosContext): Promise<PreschoolDraft> {
  const content = draft.content;
  if (!ctx.apiKey || content.schemaVersion !== "preschool-plan-v3") return draft;
  const apiKey = ctx.apiKey;
  const now = ctx.now ?? Date.now;
  const deadline = now() + (ctx.budgetMs ?? DEFAULT_BUDGET_MS);

  const slots: Array<Slot & { query: string }> = [];
  if (content.cover === null && content.coverPhotoQuery?.trim()) slots.push({ target: "cover", query: content.coverPhotoQuery.trim() });
  content.steps.forEach((step, index) => {
    if (step.illustration === null && step.photoQuery?.trim()) slots.push({ target: "step", index, query: step.photoQuery.trim() });
  });
  const chosen = slots.slice(0, MAX_PHOTOS);
  if (chosen.length === 0) return draft;

  const refs = new Map<number, PexelsPhotoRef>();
  async function resolve(slotIndex: number) {
    if (now() >= deadline) return;
    const slot = chosen[slotIndex]!;
    const [photo] = await searchPexelsPhotos(slot.query, apiKey, { perPage: 1, fetch: ctx.fetch });
    if (!photo || now() >= deadline) return;
    const bytes = await downloadPexelsJpeg(photo.mediumUrl, { fetch: ctx.fetch });
    if (!bytes) return;
    const ref = toPexelsPhotoRef(ctx.userId, photo);
    if (await ctx.upload(ref.path, bytes).catch(() => false)) refs.set(slotIndex, ref);
  }
  for (let start = 0; start < chosen.length; start += CONCURRENCY) {
    await Promise.all(chosen.slice(start, start + CONCURRENCY).map((_, offset) => resolve(start + offset).catch(() => undefined)));
  }
  if (refs.size === 0) return draft;

  const steps = content.steps.map((step) => ({ ...step }));
  let cover = content.cover;
  chosen.forEach((slot, slotIndex) => {
    const ref = refs.get(slotIndex);
    if (!ref) return;
    if (slot.target === "cover") cover = ref;
    else steps[slot.index] = { ...steps[slot.index]!, illustration: ref };
  });
  return { ...draft, content: { ...content, cover, steps } };
}
