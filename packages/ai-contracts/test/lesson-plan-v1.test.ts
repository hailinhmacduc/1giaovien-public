import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
// The schema declares "$schema": "https://json-schema.org/draft/2020-12/schema",
// which the default `ajv` export does not support — use the 2020 build.
import Ajv2020 from "ajv/dist/2020.js";
import { parseLessonPlanV1, LESSON_PLAN_V1_SCHEMA } from "../src/lesson-plan-v1.js";

// Read JSON via fs + JSON.parse rather than `import ... assert/with { type: "json" }`
// to avoid import-attribute pitfalls across the toolchain (Node 25 uses
// `with { type: "json" }`, not the older `assert { type: "json" }`).
const __dirname = dirname(fileURLToPath(import.meta.url));
const sample = JSON.parse(
  readFileSync(join(__dirname, "fixtures/lesson_plan_example.json"), "utf8")
);

describe("LessonPlanV1", () => {
  it("accepts the pack's sample plan (zod)", () => {
    const result = parseLessonPlanV1(sample);
    expect(result.ok, result.ok ? "" : JSON.stringify((result as { errors: string[] }).errors)).toBe(true);
  });

  it("sample also validates against the canonical JSON Schema (ajv)", () => {
    const ajv = new Ajv2020({ allErrors: true, strict: false });
    const validate = ajv.compile(LESSON_PLAN_V1_SCHEMA);
    const valid = validate(sample);
    expect(valid, valid ? "" : JSON.stringify(validate.errors)).toBe(true);
  });

  it("rejects an activity missing teacherActions", () => {
    const bad = structuredClone(sample);
    delete bad.activities[0].teacherActions;
    expect(parseLessonPlanV1(bad).ok).toBe(false);
  });
});
