import { describe, expect, it } from "vitest";
import { resolveWizardInitial } from "../lib/lessons/wizard-initial.js";
import { applyDefaultLibraryLevel, soleTeachingLevel, libraryEducationLevel } from "../lib/settings/teaching-levels.js";
import { defaultDurationForLevel, durationOnLevelChange } from "../components/wizard/types.js";

const subjectId = "22222222-2222-4222-8222-222222222222";
const templateSubjectId = "44444444-4444-4444-8444-444444444444";
const preferences = { defaultGradeId: 3, defaultSubjectId: subjectId, defaultDurationMinutes: 40 };
const template = {
  id: "tpl-1",
  name: "Mẫu ôn tập",
  grade_id: 7,
  subject_id: templateSubjectId,
  duration_minutes: 60,
  input_config: null,
};

describe("resolveWizardInitial", () => {
  it("fills an empty create form from the teacher's saved defaults", () => {
    const initial = resolveWizardInitial({ params: {}, preferences, levels: [] });

    expect(initial).toMatchObject({ gradeId: "3", subjectId, durationMinutes: "40", educationLevelCode: "primary" });
  });

  it("lets a dashboard deep link outrank the saved defaults", () => {
    const initial = resolveWizardInitial({
      params: { gradeId: "9", subjectId: "99999999-9999-4999-8999-999999999999", educationLevelCode: "lower_secondary" },
      preferences,
      levels: [],
    });

    expect(initial).toMatchObject({ gradeId: "9", subjectId: "99999999-9999-4999-8999-999999999999" });
  });

  it("lets a chosen template outrank both the link and the saved defaults", () => {
    const initial = resolveWizardInitial({ template, params: { gradeId: "9" }, preferences, levels: [] });

    expect(initial).toMatchObject({ gradeId: "7", subjectId: templateSubjectId, durationMinutes: "60", templateId: "tpl-1", title: "Mẫu ôn tập" });
  });

  it("keeps the level default when the saved duration is only the untouched 45", () => {
    const initial = resolveWizardInitial({
      params: {},
      preferences: { defaultGradeId: null, defaultSubjectId: null, defaultDurationMinutes: 45 },
      levels: ["primary"],
    });

    // A primary teacher who never changed the field must still get a 35' tiết.
    expect(initial.durationMinutes).toBeUndefined();
  });

  it("preselects the level of a teacher who teaches exactly one", () => {
    const initial = resolveWizardInitial({ params: {}, preferences: null, levels: ["lower_secondary"] });

    expect(initial.educationLevelCode).toBe("lower_secondary");
  });

  it("stays neutral for a teacher who teaches several levels", () => {
    const initial = resolveWizardInitial({ params: {}, preferences: null, levels: ["primary", "upper_secondary"] });

    expect(initial.educationLevelCode).toBeUndefined();
  });

  it("returns nothing to prefill for a teacher with no saved settings", () => {
    expect(resolveWizardInitial({ params: {}, preferences: null, levels: [] })).toEqual({});
  });
});

describe("durationOnLevelChange", () => {
  it("follows the new level while the teacher has not touched the duration", () => {
    expect(durationOnLevelChange(defaultDurationForLevel("lower_secondary"), "lower_secondary", "primary")).toBe(35);
    expect(durationOnLevelChange(defaultDurationForLevel(""), "", "primary")).toBe(35);
  });

  it("keeps a duration the teacher chose", () => {
    expect(durationOnLevelChange(40, "primary", "lower_secondary")).toBe(40);
    expect(durationOnLevelChange(90, "", "upper_secondary")).toBe(90);
  });
});

describe("teaching levels", () => {
  it("names the level only when there is exactly one", () => {
    expect(soleTeachingLevel(["primary"])).toBe("primary");
    expect(soleTeachingLevel(["primary", "lower_secondary"])).toBeNull();
    expect(soleTeachingLevel([])).toBeNull();
    expect(soleTeachingLevel(["khong_hop_le"])).toBeNull();
  });

  it("translates a profile level into the library's filter value", () => {
    expect(libraryEducationLevel("lower_secondary")).toBe("LOWER_SECONDARY");
    expect(libraryEducationLevel(null)).toBeNull();
  });
});

describe("applyDefaultLibraryLevel", () => {
  it("opens the shared library on the level a teacher actually teaches", () => {
    const params = new URLSearchParams();

    applyDefaultLibraryLevel(params, ["primary"]);

    expect(params.get("education_level")).toBe("PRIMARY");
  });

  it("never overrides a filter the teacher chose", () => {
    const chosen = new URLSearchParams({ education_level: "UPPER_SECONDARY" });
    applyDefaultLibraryLevel(chosen, ["primary"]);
    expect(chosen.get("education_level")).toBe("UPPER_SECONDARY");

    const byGrade = new URLSearchParams({ grade: "9" });
    applyDefaultLibraryLevel(byGrade, ["primary"]);
    expect(byGrade.get("education_level")).toBeNull();
  });

  it("stays neutral when the teacher teaches several levels or none", () => {
    const several = new URLSearchParams();
    applyDefaultLibraryLevel(several, ["primary", "lower_secondary"]);
    expect(several.get("education_level")).toBeNull();

    const none = new URLSearchParams();
    applyDefaultLibraryLevel(none, []);
    expect(none.get("education_level")).toBeNull();
  });
});
