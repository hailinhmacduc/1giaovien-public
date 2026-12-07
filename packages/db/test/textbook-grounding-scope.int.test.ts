import { afterEach, describe, expect, it } from "vitest";
import { admin } from "./helpers.js";

type Fixture = {
  editionIds: string[];
  textbookIds: string[];
  seriesIds: string[];
};

const fixtures: Fixture[] = [];

async function createFixture(): Promise<Fixture> {
  const suffix = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
  const fixture: Fixture = { editionIds: [], textbookIds: [], seriesIds: [] };
  fixtures.push(fixture);

  const series = await admin
    .from("textbook_series")
    .insert({ slug: `grounding-${suffix}`, name_vi: "Bộ SGK kiểm thử grounding" })
    .select("id")
    .single();
  if (series.error) throw series.error;
  fixture.seriesIds.push(series.data.id);

  const textbook = await admin
    .from("textbooks")
    .insert({
      series_id: series.data.id,
      education_level_code: "primary",
      grade_id: 1,
      subject_id: "11111111-1111-1111-1111-111111111111",
      title: "Toán kiểm thử grounding",
      normalized_title: `toan-kiem-thu-grounding-${suffix}`,
    })
    .select("id")
    .single();
  if (textbook.error) throw textbook.error;
  fixture.textbookIds.push(textbook.data.id);

  const edition = await admin
    .from("textbook_editions")
    .insert({ textbook_id: textbook.data.id, edition_label: "Bản kiểm thử" })
    .select("id")
    .single();
  if (edition.error) throw edition.error;
  fixture.editionIds.push(edition.data.id);

  return fixture;
}

async function insertTextbookLesson(
  fixture: Fixture,
  input: { pageStart: number; pageEnd: number | null },
) {
  const saved = await admin
    .from("textbook_lessons")
    .insert({
      edition_id: fixture.editionIds[0],
      lesson_title: "Bài kiểm thử phạm vi",
      page_start: input.pageStart,
      page_end: input.pageEnd,
      source: "manual",
    })
    .select("page_start, page_end")
    .single();
  if (saved.error) throw saved.error;
  return saved.data;
}

afterEach(async () => {
  for (const fixture of fixtures.splice(0)) {
    for (const editionId of fixture.editionIds) {
      await admin.from("textbook_editions").delete().eq("id", editionId);
    }
    for (const textbookId of fixture.textbookIds) {
      await admin.from("textbooks").delete().eq("id", textbookId);
    }
    for (const seriesId of fixture.seriesIds) {
      await admin.from("textbook_series").delete().eq("id", seriesId);
    }
  }
});

describe("textbook lesson grounding scope", () => {
  it("accepts a bounded textbook lesson and rejects an inverted range", async () => {
    const fixture = await createFixture();
    const saved = await insertTextbookLesson(fixture, { pageStart: 34, pageEnd: 52 });
    expect(saved.page_end).toBe(52);

    await expect(insertTextbookLesson(fixture, { pageStart: 53, pageEnd: 52 })).rejects.toThrow();
  });

  it("keeps an old lesson without an end page ineligible", async () => {
    const fixture = await createFixture();
    const saved = await insertTextbookLesson(fixture, { pageStart: 34, pageEnd: null });
    expect(saved.page_end).toBeNull();
  });
});
