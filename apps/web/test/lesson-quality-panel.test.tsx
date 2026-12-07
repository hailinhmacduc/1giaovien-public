// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { LessonPlanCustomV1 } from "@soanday/ai-contracts/src/lesson-form.js";
import { QualityPanel } from "../components/editor/quality-panel.js";

afterEach(cleanup);

/** Giáo án rút gọn, đủ để bộ luật chấm có cái mà soi. */
function plan(options: { sanPham?: boolean } = {}): LessonPlanCustomV1 {
  const suffix = options.sanPham ? " Sản phẩm cần đạt: bài làm trên vở." : "";
  return {
    schemaVersion: "lesson-plan-custom-v1",
    metadata: { title: "Bài mẫu", grade: 7, subject: "Toán", durationMinutes: 45 },
    form: { id: "f1", name: "KHDH" },
    nodes: [
      {
        kind: "section",
        id: "s1",
        title: "I. MỤC TIÊU",
        children: [
          { kind: "field", id: "f-mt", label: "Mục tiêu", hint: "", multiline: true, bind: null, value: "- Viết được công thức" },
        ],
      },
      {
        kind: "repeat",
        id: "r1",
        label: "Hoạt động",
        itemLabel: "Hoạt động",
        template: [],
        items: [
          {
            id: "hd1",
            title: "Hoạt động 1 · Khởi động · 45 phút",
            children: [
              { kind: "field", id: "f-hd1", label: "Nội dung", hint: "", multiline: true, bind: null, value: `Học sinh làm việc nhóm.${suffix}` },
            ],
          },
        ],
      },
    ],
  };
}

function gaugeLabel(container: HTMLElement): string {
  return container.querySelector("section")?.textContent ?? "";
}

describe("QualityPanel", () => {
  it("chấm ngay khi mở, không cần gọi AI", () => {
    render(<QualityPanel content={plan()} onFocus={() => {}} />);
    expect(screen.getByRole("heading", { name: "Chất lượng giáo án" })).toBeTruthy();
    // Chưa chấm AI thì không được phép xếp mức — con số mới chỉ là phần máy chấm.
    expect(screen.getByText("Chưa xếp mức")).toBeTruthy();
  });

  it("giáo viên sửa nội dung là điểm đổi theo, không phải bấm gì thêm", () => {
    const before = render(<QualityPanel content={plan()} onFocus={() => {}} />);
    const textBefore = gaugeLabel(before.container);
    cleanup();

    const after = render(<QualityPanel content={plan({ sanPham: true })} onFocus={() => {}} />);
    expect(gaugeLabel(after.container)).not.toBe(textBefore);
  });

  it("mở sẵn checklist, nói rõ mục kiểm nào do máy, mục nào chờ AI", () => {
    render(<QualityPanel content={plan()} onFocus={() => {}} />);
    expect(screen.getByRole("tab", { name: "Điểm & checklist" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getAllByText("Tự động").length).toBeGreaterThan(0);
    // Có chú thích giải thích hai loại tiêu chí.
    expect(screen.getByText(/phần mềm tự kiểm theo luật/)).toBeTruthy();
    expect(screen.getAllByText("AI").length).toBeGreaterThan(0);
    // Chưa chấm AI thì mục kiểm AI để dấu chờ chứ không tính là trượt.
    expect(screen.getAllByText("•").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/chờ AI chấm/).length).toBeGreaterThan(0);
  });

  it("đổi bộ tiêu chuẩn ngay trong bảng", () => {
    const onChangeRubric = vi.fn();
    render(
      <QualityPanel
        content={plan()}
        rubrics={[]}
        rubricRef="builtin:tu-do"
        onChangeRubric={onChangeRubric}
        onFocus={() => {}}
      />,
    );
    fireEvent.change(screen.getByLabelText("Đổi bộ tiêu chuẩn"), { target: { value: "builtin:cv5512" } });
    expect(onChangeRubric).toHaveBeenCalledWith("builtin:cv5512");
  });

  it("góp ý AI dẫn tới đúng ô trong giáo án", () => {
    const onFocus = vi.fn();
    render(
      <QualityPanel
        content={plan()}
        review={{ status: "ready", review: { summary: "Ổn", issues: [{ nodeId: "f-mt", severity: "warning", message: "Mục tiêu chưa đo được", suggestion: null, source: "ai" }] } }}
        onFocus={onFocus}
      />,
    );
    fireEvent.click(screen.getByRole("tab", { name: /Góp ý AI/ }));
    expect(screen.getByText("Mục tiêu chưa đo được")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Nhảy tới ô này/ }));
    expect(onFocus).toHaveBeenCalledWith("f-mt");
  });
});
