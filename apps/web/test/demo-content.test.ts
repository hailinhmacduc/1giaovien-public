import { describe, expect, it } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEMO_MATERIALS, DEMO_TEMPLATES, DEMO_TOOLKIT_LESSONS, DEMO_DERIVATIVES } from "../components/demo-content.js";
import { TemplateList } from "../components/templates/template-list.js";
import { parseQuizAnswerKey } from "@soanday/domain";

describe("teaching tools demo content", () => {
  it("provides stable demo records for every empty surface", () => {
    expect(DEMO_TEMPLATES).toHaveLength(3);
    expect(DEMO_MATERIALS).toHaveLength(4);
    expect(DEMO_TOOLKIT_LESSONS).toHaveLength(1);
    expect(Object.keys(DEMO_DERIVATIVES)).toEqual(["quiz", "worksheet"]);
    expect(DEMO_TEMPLATES[0]?.subject_name).toBe("Toán");
    expect(DEMO_MATERIALS[0]?.filename).toMatch(/\.pdf$/i);
    expect(parseQuizAnswerKey(DEMO_DERIVATIVES.quiz.content, DEMO_DERIVATIVES.quiz.answerKey)).toMatchObject({ ok: true });
  });

  it("renders the template demo instead of a blank empty state", () => {
    const markup = renderToStaticMarkup(
      React.createElement(TemplateList, { items: [], subjectNames: {} }),
    );

    expect(markup).toContain("Mẫu minh họa");
    expect(markup).toContain("Phép cộng trong phạm vi 100");
    expect(markup).toContain("Xem trước");
  });
});
