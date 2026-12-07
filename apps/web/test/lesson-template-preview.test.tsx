/** @vitest-environment jsdom */
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TemplatePreviewDialog } from "../components/templates/template-preview-dialog.js";

describe("template preview dialog", () => {
  it("shows safe revision content and closes accessibly", () => {
    const onClose = vi.fn();
    render(<TemplatePreviewDialog open templateId="tpl-1" title="Phép cộng phân số" onClose={onClose} onUse={vi.fn()} preview={{
      id: "tpl-1", sourceType: "COMMUNITY", status: "PUBLISHED", visibility: "PUBLIC", educationLevel: "PRIMARY", grade: 4,
      subjectId: "subject-1", title: "Phép cộng phân số", hasSlide: true, useCount: 2, saveCount: 1, durationMinutes: 40,
      revisionId: "rev-1", revisionNo: 1, structuredContent: { schemaVersion: "lesson-plan-v1", metadata: { title: "Phép cộng phân số" } },
    }} />);
    expect(screen.getByRole("dialog", { name: "Xem trước giáo án" })).toBeTruthy();
    expect(screen.getByText(/Phiên bản 1/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Đóng xem trước" }));
    expect(onClose).toHaveBeenCalledOnce();
  });
});

afterEach(() => cleanup());

describe("template preview dialog content", () => {
  const preview = {
    id: "tpl-2", sourceType: "COMMUNITY", status: "PUBLISHED", visibility: "PUBLIC", educationLevel: "UPPER_SECONDARY", grade: 12,
    subjectId: "subject-2", subjectName: "Toán", title: "Đường tiệm cận", hasSlide: false, useCount: 0, saveCount: 0, durationMinutes: 45,
    revisionId: "rev-2", revisionNo: 3,
    structuredContent: {
      schemaVersion: "lesson-plan-v1",
      metadata: { title: "Đường tiệm cận", textbookLabel: "Toán 12 – KNTT" },
      objectives: [{ id: "o1", text: "Nêu được định nghĩa tiệm cận ngang.", category: "knowledge_skill" }],
      activities: [{ id: "a1", title: "Khởi động: quan sát đồ thị", durationMinutes: 5, teacherActions: ["Chiếu Hình 1.18"], studentActions: ["Quan sát và nhận xét"], resources: [] }],
      assessment: { duringLesson: ["Học sinh nêu được nhận xét trực quan."], afterLesson: [] },
      preparation: { teacher: ["Máy chiếu"], students: ["Vở ghi"] },
    },
  } as const;

  it("shows the objectives, lesson flow and assessment a teacher needs to judge the plan", () => {
    render(<TemplatePreviewDialog open templateId="tpl-2" title="Đường tiệm cận" onClose={vi.fn()} onUse={vi.fn()} preview={preview as never} />);
    expect(screen.getByText("Nêu được định nghĩa tiệm cận ngang.")).toBeTruthy();
    expect(screen.getByText("Khởi động: quan sát đồ thị")).toBeTruthy();
    expect(screen.getByText("Chiếu Hình 1.18")).toBeTruthy();
    expect(screen.getByText("Học sinh nêu được nhận xét trực quan.")).toBeTruthy();
    expect(screen.getByText("Máy chiếu")).toBeTruthy();
    expect(screen.getByText("Toán 12 – KNTT")).toBeTruthy();
  });

  it("says a section is empty instead of claiming assessment evidence that is not there", () => {
    const bare = { ...preview, structuredContent: { schemaVersion: "lesson-plan-v1" } };
    render(<TemplatePreviewDialog open templateId="tpl-2" title="Đường tiệm cận" onClose={vi.fn()} onUse={vi.fn()} preview={bare as never} />);
    expect(screen.getByText("Mẫu này chưa ghi cách đánh giá.")).toBeTruthy();
    expect(screen.getByText("Mẫu này chưa ghi mục tiêu.")).toBeTruthy();
  });

  it("blocks a second Dùng mẫu click while the first clone is still running", () => {
    const onUse = vi.fn();
    render(<TemplatePreviewDialog open using templateId="tpl-2" title="Đường tiệm cận" onClose={vi.fn()} onUse={onUse} preview={preview as never} />);
    const button = screen.getByRole("button", { name: "Đang tạo giáo án…" });
    fireEvent.click(button);
    expect(onUse).not.toHaveBeenCalled();
  });
});

describe("preview dialog layering", () => {
  const preview = {
    id: "tpl-3", sourceType: "OFFICIAL", status: "PUBLISHED", visibility: "PUBLIC", educationLevel: "PRIMARY", grade: 1,
    subjectId: "subject-3", subjectName: "Toán", title: "Phép cộng trong phạm vi 10", hasSlide: true, useCount: 0, saveCount: 0,
    durationMinutes: 35, revisionId: "rev-3", revisionNo: 1,
    structuredContent: { schemaVersion: "lesson-plan-v1", objectives: [{ id: "o1", text: "Cộng được hai số." }] },
  } as const;

  it("escapes the transformed .page-transition ancestor and dims the whole viewport", () => {
    // Every (app) page renders inside .page-transition, whose settled transform makes
    // it the containing block for `position: fixed`. Without a portal the dialog opens
    // partway down the scrolled list and only dims the content column.
    const pageTransition = document.createElement("div");
    pageTransition.className = "page-transition";
    document.body.append(pageTransition);

    render(<TemplatePreviewDialog open templateId="tpl-3" title="Phép cộng trong phạm vi 10" onClose={vi.fn()} onUse={vi.fn()} preview={preview as never} />, { container: pageTransition });

    const dialog = screen.getByRole("dialog", { name: "Xem trước giáo án" });
    expect(dialog.closest(".page-transition")).toBeNull();
    const backdrop = screen.getByRole("button", { name: "Đóng bản xem trước" });
    expect(backdrop.className).toContain("backdrop-blur-sm");
    expect(backdrop.className).toContain("inset-0");

    pageTransition.remove();
  });

  it("closes when the backdrop is clicked", () => {
    const onClose = vi.fn();
    render(<TemplatePreviewDialog open templateId="tpl-3" title="Phép cộng trong phạm vi 10" onClose={onClose} onUse={vi.fn()} preview={preview as never} />);
    fireEvent.click(screen.getByRole("button", { name: "Đóng bản xem trước" }));
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe("preview dialog scroll lock", () => {
  const preview = {
    id: "tpl-4", sourceType: "OFFICIAL", status: "PUBLISHED", visibility: "PUBLIC", educationLevel: "PRIMARY", grade: 1,
    subjectId: "subject-4", subjectName: "Toán", title: "Phép cộng", hasSlide: false, useCount: 0, saveCount: 0,
    durationMinutes: 35, revisionId: "rev-4", revisionNo: 1,
    structuredContent: { schemaVersion: "lesson-plan-v1" },
  } as const;

  it("holds the page still while open and restores it on close", () => {
    const { unmount } = render(<TemplatePreviewDialog open templateId="tpl-4" title="Phép cộng" onClose={vi.fn()} onUse={vi.fn()} preview={preview as never} />);
    expect(document.body.style.overflow).toBe("hidden");
    unmount();
    expect(document.body.style.overflow).toBe("");
  });
});
