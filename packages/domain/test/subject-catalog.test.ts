import { describe, expect, it } from "vitest";
import {
  MOET_SUBJECTS_BY_LEVEL,
  filterSubjectsByLevel,
  isSubjectAllowedForLevel,
} from "../src/homeroom/subject-catalog.js";

const subject = (name_vi: string) => ({ id: name_vi, name_vi });

// Full observed catalog from the DB `subjects` table (dropdown order).
const ALL_SUBJECTS = [
  "Âm nhạc", "Công nghệ", "Đạo đức", "Địa lí", "Giáo dục công dân",
  "Giáo dục kinh tế và pháp luật", "Giáo dục thể chất", "Hóa học",
  "Hoạt động trải nghiệm", "Khoa học", "Khoa học tự nhiên", "Lịch sử",
  "Lịch sử và Địa lí", "Mĩ thuật", "Môn học khác", "Ngữ văn", "Sinh học",
  "Tiếng Anh", "Tiếng Việt", "Tin học", "Toán", "Tự nhiên và Xã hội", "Vật lí",
].map(subject);

const names = (rows: Array<{ name_vi: string }>) => rows.map((r) => r.name_vi);

describe("MOET subject catalog by education level (TT32/2018)", () => {
  it("PRIMARY (Tiểu học) keeps primary-only subjects and drops secondary ones", () => {
    const kept = names(filterSubjectsByLevel(ALL_SUBJECTS, "PRIMARY"));
    expect(kept).toContain("Tiếng Việt");
    expect(kept).toContain("Tự nhiên và Xã hội");
    expect(kept).toContain("Khoa học");
    expect(kept).toContain("Đạo đức");
    // Not taught as standalone subjects at primary:
    expect(kept).not.toContain("Vật lí");
    expect(kept).not.toContain("Hóa học");
    expect(kept).not.toContain("Sinh học");
    expect(kept).not.toContain("Khoa học tự nhiên");
    expect(kept).not.toContain("Ngữ văn");
    expect(kept).not.toContain("Giáo dục công dân");
  });

  it("LOWER_SECONDARY (THCS) uses integrated KHTN, not separate Physics/Chemistry/Biology", () => {
    const kept = names(filterSubjectsByLevel(ALL_SUBJECTS, "LOWER_SECONDARY"));
    expect(kept).toContain("Khoa học tự nhiên");
    expect(kept).toContain("Lịch sử và Địa lí");
    expect(kept).toContain("Giáo dục công dân");
    expect(kept).toContain("Ngữ văn");
    // Integrated at THCS — must not appear as standalone subjects:
    expect(kept).not.toContain("Vật lí");
    expect(kept).not.toContain("Hóa học");
    expect(kept).not.toContain("Sinh học");
    expect(kept).not.toContain("Lịch sử");
    expect(kept).not.toContain("Địa lí");
    expect(kept).not.toContain("Tiếng Việt");
  });

  it("UPPER_SECONDARY (THPT) separates Physics/Chemistry/Biology and History/Geography", () => {
    const kept = names(filterSubjectsByLevel(ALL_SUBJECTS, "UPPER_SECONDARY"));
    expect(kept).toContain("Vật lí");
    expect(kept).toContain("Hóa học");
    expect(kept).toContain("Sinh học");
    expect(kept).toContain("Lịch sử");
    expect(kept).toContain("Địa lí");
    expect(kept).toContain("Giáo dục kinh tế và pháp luật");
    // Integrated forms and civic education belong to THCS/primary:
    expect(kept).not.toContain("Khoa học tự nhiên");
    expect(kept).not.toContain("Lịch sử và Địa lí");
    expect(kept).not.toContain("Giáo dục công dân");
    expect(kept).not.toContain("Tiếng Việt");
  });

  it("keeps the 'Môn học khác' catch-all at every level", () => {
    for (const level of ["PRIMARY", "LOWER_SECONDARY", "UPPER_SECONDARY"] as const) {
      expect(names(filterSubjectsByLevel(ALL_SUBJECTS, level))).toContain("Môn học khác");
    }
  });

  it("normalizes 'lý' vs 'lí' spelling when matching", () => {
    expect(isSubjectAllowedForLevel("Vật lý", "UPPER_SECONDARY")).toBe(true);
    expect(isSubjectAllowedForLevel("Địa lý", "UPPER_SECONDARY")).toBe(true);
    expect(isSubjectAllowedForLevel("  vật  lí ", "UPPER_SECONDARY")).toBe(true);
  });

  it("returns every subject unchanged when the level is unknown/null", () => {
    expect(filterSubjectsByLevel(ALL_SUBJECTS, null)).toHaveLength(ALL_SUBJECTS.length);
  });

  it("exposes a canonical list for each level", () => {
    expect(MOET_SUBJECTS_BY_LEVEL.PRIMARY.length).toBeGreaterThan(0);
    expect(MOET_SUBJECTS_BY_LEVEL.LOWER_SECONDARY.length).toBeGreaterThan(0);
    expect(MOET_SUBJECTS_BY_LEVEL.UPPER_SECONDARY.length).toBeGreaterThan(0);
  });
});
