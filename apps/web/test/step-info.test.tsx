// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { StepInfo } from "../components/wizard/step-info.js";
import type { WizardFormState } from "../components/wizard/types.js";

beforeEach(() => vi.stubGlobal("React", React));

afterEach(() => {
  cleanup();
  delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  vi.unstubAllGlobals();
});

const form: WizardFormState = {
  educationLevelCode: "upper_secondary",
  gradeId: "12",
  subjectId: "math",
  title: "phương",
  durationMinutes: 45,
  difficultyLevel: "",
  additionalRequirements: "",
  freeTopicText: "",
  selectedOutcomes: [],
  selectedSourceDocumentIds: [],
  textbookScope: null,
  freeformMode: false,
  description: "",
};

describe("StepInfo SGK title suggestions", () => {
  it("renders the floating suggestion list on an opaque design-system surface", () => {
    render(
      <StepInfo
        form={form}
        educationLevels={[{ code: "upper_secondary", name_vi: "THPT" }]}
        grades={[{ id: 12, education_level_code: "upper_secondary", name_vi: "Lớp 12" }]}
        subjects={[{ id: "math", name_vi: "Toán" }]}
        textbookEditions={[{
          id: "edition-1",
          textbookId: "textbook-1",
          textbookTitle: "Toán 12 tập 2 - KNTT",
          editionLabel: "Nguồn Drive",
        }]}
        textbookLessons={[{
          id: "lesson-1",
          edition_id: "edition-1",
          chapter_title: "Chương V",
          lesson_code: "Bài 14",
          lesson_title: "Bài 14. Phương trình mặt phẳng",
          page_start: 32,
          page_end: 42,
          sort_order: 14,
        }]}
        textbookLoading={false}
        onChangeEducationLevel={vi.fn()}
        onChangeGrade={vi.fn()}
        onChangeSubject={vi.fn()}
        onChangeField={vi.fn()}
        onChangeTitle={vi.fn()}
        onToggleFreeform={vi.fn()}
        onSelectTextbookLesson={vi.fn()}
      />,
    );

    fireEvent.focus(screen.getByLabelText("Tên bài dạy"));
    const suggestions = screen.getByRole("listbox");

    expect(suggestions.classList.contains("bg-canvas-50")).toBe(true);
    expect(suggestions.classList.contains("bg-canvas-0")).toBe(false);
    expect(suggestions.textContent).toContain("tr. 32–42");
    expect(suggestions.textContent).not.toMatch(/sẵn sàng|kiểm duyệt|review|package/iu);
  });

  it("supports keyboard navigation, exact selection and Escape", () => {
    const onSelect = vi.fn();
    render(
      <StepInfo
        form={{ ...form, title: "nguyen ham" }}
        educationLevels={[{ code: "upper_secondary", name_vi: "THPT" }]}
        grades={[{ id: 12, education_level_code: "upper_secondary", name_vi: "Lớp 12" }]}
        subjects={[{ id: "math", name_vi: "Toán" }]}
        textbookEditions={[
          { id: "edition-1", textbookId: "textbook-1", textbookTitle: "Toán 12 tập 1", editionLabel: "Kết nối tri thức" },
          { id: "edition-2", textbookId: "textbook-2", textbookTitle: "Toán 12 tập 2", editionLabel: "Cánh diều" },
        ]}
        textbookLessons={[
          { id: "lesson-1", edition_id: "edition-1", chapter_title: null, lesson_code: "Bài 2", lesson_title: "Bài 2. Nguyên hàm", page_start: 20, page_end: 24, sort_order: 2 },
          { id: "lesson-2", edition_id: "edition-2", chapter_title: null, lesson_code: "Bài 7", lesson_title: "Bài 7. Nguyên hàm và tích phân", page_start: 70, page_end: 75, sort_order: 7 },
        ]}
        textbookLoading={false}
        onChangeEducationLevel={vi.fn()}
        onChangeGrade={vi.fn()}
        onChangeSubject={vi.fn()}
        onChangeField={vi.fn()}
        onChangeTitle={vi.fn()}
        onToggleFreeform={vi.fn()}
        onSelectTextbookLesson={onSelect}
      />,
    );

    const input = screen.getByLabelText("Tên bài dạy");
    act(() => input.focus());
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(within(screen.getByRole("listbox")).getAllByRole("option")[1]!.getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: "lesson-2", edition_id: "edition-2" }));

    fireEvent.focus(input);
    expect(screen.getByRole("listbox")).toBeTruthy();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("uses a contained scroll surface, two truncated rows and 44px touch targets", () => {
    render(
      <StepInfo
        form={{ ...form, title: "phuong" }}
        educationLevels={[{ code: "upper_secondary", name_vi: "THPT" }]}
        grades={[{ id: 12, education_level_code: "upper_secondary", name_vi: "Lớp 12" }]}
        subjects={[{ id: "math", name_vi: "Toán" }]}
        textbookEditions={[{ id: "edition-1", textbookId: "textbook-1", textbookTitle: "Tên bộ sách giáo khoa rất dài để kiểm tra không bị tràn trên màn hình nhỏ", editionLabel: "Kết nối tri thức với cuộc sống" }]}
        textbookLessons={[{ id: "lesson-1", edition_id: "edition-1", chapter_title: null, lesson_code: "Bài 15", lesson_title: "Bài 15. Phương trình đường thẳng trong không gian với một tiêu đề rất dài", page_start: 43, page_end: 51, sort_order: 15 }]}
        textbookLoading={false}
        onChangeEducationLevel={vi.fn()}
        onChangeGrade={vi.fn()}
        onChangeSubject={vi.fn()}
        onChangeField={vi.fn()}
        onChangeTitle={vi.fn()}
        onToggleFreeform={vi.fn()}
        onSelectTextbookLesson={vi.fn()}
      />,
    );

    fireEvent.focus(screen.getByLabelText("Tên bài dạy"));
    const list = screen.getByRole("listbox");
    const option = within(list).getByRole("option");
    const rows = option.querySelectorAll("span");
    expect(list.className).toContain("max-h-80");
    expect(list.className).toContain("overflow-y-auto");
    expect(list.className).toContain("max-w-full");
    expect(option.className).toContain("min-h-11");
    expect(option.className).toContain("overflow-hidden");
    expect(rows).toHaveLength(2);
    expect([...rows].every((row) => row.classList.contains("truncate"))).toBe(true);
    expect(list.textContent).not.toMatch(/Sẵn sàng AI|Đang chờ kiểm duyệt nguồn|Chưa sẵn sàng AI|OCR|review|package|certification/iu);
  });

  it("scrolls the active descendant through eight results without stealing input focus", async () => {
    const scrollIntoView = vi.fn();
    Object.defineProperty(Element.prototype, "scrollIntoView", {
      configurable: true,
      value: scrollIntoView,
    });
    const onSelect = vi.fn();
    const lessons = Array.from({ length: 8 }, (_, index) => ({
      id: `lesson-${index + 1}`,
      edition_id: "edition-1",
      chapter_title: null,
      lesson_code: `Bài ${index + 1}`,
      lesson_title: `Bài ${index + 1}. Hình học không gian ${index + 1}`,
      page_start: 10 + index,
      page_end: 10 + index,
      sort_order: index + 1,
    }));
    render(
      <StepInfo
        form={{ ...form, title: "hinh hoc khong gian" }}
        educationLevels={[{ code: "upper_secondary", name_vi: "THPT" }]}
        grades={[{ id: 12, education_level_code: "upper_secondary", name_vi: "Lớp 12" }]}
        subjects={[{ id: "math", name_vi: "Toán" }]}
        textbookEditions={[{ id: "edition-1", textbookId: "textbook-1", textbookTitle: "Toán 12", editionLabel: "Kết nối tri thức" }]}
        textbookLessons={lessons}
        textbookLoading={false}
        onChangeEducationLevel={vi.fn()}
        onChangeGrade={vi.fn()}
        onChangeSubject={vi.fn()}
        onChangeField={vi.fn()}
        onChangeTitle={vi.fn()}
        onToggleFreeform={vi.fn()}
        onSelectTextbookLesson={onSelect}
      />,
    );

    const input = screen.getByLabelText("Tên bài dạy");
    act(() => input.focus());
    scrollIntoView.mockClear();
    for (let index = 0; index < 7; index += 1) fireEvent.keyDown(input, { key: "ArrowDown" });

    const lastOption = within(screen.getByRole("listbox")).getAllByRole("option")[7]!;
    expect(input.getAttribute("aria-activedescendant")).toBe(lastOption.id);
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" }));
    expect(document.activeElement).toBe(input);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: "lesson-8" }));

    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(input.getAttribute("aria-activedescendant")).toBe(lastOption.id);
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(document.activeElement).toBe(input);

  });
});
