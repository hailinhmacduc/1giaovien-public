import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

vi.mock("server-only", () => ({}));

import { listPublicLessonTemplates } from "../lib/lesson-templates/library-service.js";

const ownerId = "11111111-1111-4111-8111-111111111111";
const avatarPath = `teachers/${ownerId}/33333333-3333-4333-8333-333333333333.webp`;
const subjectId = "44444444-4444-4444-8444-444444444444";

const templateRow = {
  id: "tpl-1",
  source_type: "COMMUNITY",
  status: "PUBLISHED",
  visibility: "PUBLIC",
  education_level: "PRIMARY",
  grade_id: 4,
  subject_id: subjectId,
  title: "Phép cộng phân số",
  summary: "Giúp học sinh vận dụng quy tắc cộng phân số.",
  topic: "Phân số",
  curriculum_version: null,
  textbook_series: null,
  duration_minutes: 40,
  has_slide: false,
  quality_score: null,
  owner_user_id: ownerId,
  current_published_revision_id: "rev-1",
  latest_draft_revision_id: null,
  published_at: "2026-09-01T00:00:00.000Z",
};

/** Supabase double: any filter chain is awaitable and answers per table. */
function libraryDb(rows: Record<string, unknown[]>) {
  return {
    from: vi.fn((table: string) => {
      const result = () => Promise.resolve({ data: rows[table] ?? [], error: null });
      const chain: Record<string, unknown> = {
        then: (...args: Parameters<Promise<unknown>["then"]>) => result().then(...args),
      };
      for (const method of ["select", "eq", "not", "in", "gte", "lte", "order", "limit", "textSearch"]) {
        chain[method] = () => chain;
      }
      return chain;
    }),
    storage: { from: vi.fn(() => ({ getPublicUrl: (path: string) => ({ data: { publicUrl: `https://db.example.com/storage/v1/object/public/avatars/${path}` } }) })) },
  } as unknown as SupabaseClient;
}

const query = { tab: "POPULAR", sort: "NEWEST", limit: 24 } as Parameters<typeof listPublicLessonTemplates>[1];

describe("shared library contributors", () => {
  it("carries the contributor's avatar so their photo can appear on the card", async () => {
    const db = libraryDb({
      lesson_templates: [templateRow],
      teacher_profiles: [{ user_id: ownerId, full_name: "Lê Quốc Hưng", avatar_path: avatarPath }],
      subjects: [{ id: subjectId, name_vi: "Toán", slug: "toan" }],
    });

    const result = await listPublicLessonTemplates(db, query, "viewer-1");

    expect(result.items[0]?.contributor).toMatchObject({
      displayName: "Lê Quốc Hưng",
      avatarUrl: `https://db.example.com/storage/v1/object/public/avatars/${avatarPath}`,
    });
  });

  it("leaves the avatar undefined when the contributor has not uploaded one", async () => {
    const db = libraryDb({
      lesson_templates: [templateRow],
      teacher_profiles: [{ user_id: ownerId, full_name: "Lê Quốc Hưng", avatar_path: null }],
      subjects: [{ id: subjectId, name_vi: "Toán", slug: "toan" }],
    });

    const result = await listPublicLessonTemplates(db, query, "viewer-1");

    expect(result.items[0]?.contributor?.avatarUrl).toBeUndefined();
  });

  it("does not attribute a photo to the official 1giaovien source", async () => {
    const db = libraryDb({
      lesson_templates: [{ ...templateRow, source_type: "OFFICIAL" }],
      teacher_profiles: [{ user_id: ownerId, full_name: "Lê Quốc Hưng", avatar_path: avatarPath }],
      subjects: [{ id: subjectId, name_vi: "Toán", slug: "toan" }],
    });

    const result = await listPublicLessonTemplates(db, query, "viewer-1");

    expect(result.items[0]?.contributor).toEqual({ displayName: "1giaovien", badge: "1giaovien" });
  });
});
