// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { LessonPlanV2 } from "@soanday/ai-contracts";
import { CanvasV2 } from "../components/editor/canvas-v2.js";
import { OutlineV2 } from "../components/editor/outline-v2.js";

afterEach(cleanup);

function makePlan(): LessonPlanV2 {
  return {
    schemaVersion: "lesson-plan-v2",
    metadata: { title: "Phép cộng trong phạm vi 100", grade: 3, subject: "Toán", durationMinutes: 40 },
    objectives: {
      knowledge: ["Nhận biết phép cộng có nhớ trong phạm vi 100."],
      competencies: {
        general: [{ name: "Tự chủ và tự học", text: "Tự giác hoàn thành nhiệm vụ học tập." }],
        specific: [{ name: "Tư duy và lập luận toán học", text: "Giải thích được cách đặt tính." }],
      },
      qualities: [{ name: "Chăm chỉ", text: "Tích cực tham gia hoạt động học tập." }],
    },
    materials: { teacher: ["Bảng phụ"], students: ["Sách giáo khoa"] },
    activities: [{
      id: "hd1",
      title: "Hoạt động 1: Khởi động",
      phase: "khoi_dong",
      durationMinutes: 5,
      objective: ["Tạo hứng thú học tập."],
      content: ["Trò chơi khởi động."],
      product: ["Câu trả lời của học sinh."],
      organization: {
        transfer: ["Giáo viên nêu luật chơi."],
        perform: ["Học sinh tham gia trò chơi."],
        report: ["Học sinh trình bày kết quả."],
        conclude: ["Giáo viên nhận xét, dẫn dắt vào bài."],
      },
      sourceRefs: ["T1"],
    }],
    citations: [],
    assumptions: ["Điều chỉnh nhịp độ theo lớp học."],
  };
}

describe("CanvasV2", () => {
  it("sends newline-separated activity organization text to its canonical path", () => {
    const onFieldChange = vi.fn();
    render(<CanvasV2 content={makePlan()} onFieldChange={onFieldChange} activeActivityIndex={0} />);

    fireEvent.change(screen.getByRole("textbox", { name: "Chuyển giao nhiệm vụ" }), {
      target: { value: "Nêu luật chơi.\nChia nhóm." },
    });

    expect(onFieldChange).toHaveBeenCalledWith(
      ["activities", 0, "organization", "transfer"],
      ["Nêu luật chơi.", "Chia nhóm."],
    );
  });

  it("keeps duration, phase, and source provenance out of editable controls", () => {
    render(<CanvasV2 content={makePlan()} onFieldChange={vi.fn()} activeActivityIndex={null} />);

    expect(screen.getByText(/5 phút/)).toBeTruthy();
    expect(screen.getByText(/Khởi động/)).toBeTruthy();
    expect(screen.getByText(/T1/)).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: /thời lượng|giai đoạn|nguồn/i })).toBeNull();
  });
});

describe("OutlineV2", () => {
  it("selects an activity", () => {
    const onSelect = vi.fn();
    render(
      <OutlineV2
        activities={makePlan().activities}
        activeIndex={null}
        onSelect={onSelect}
        onAdd={vi.fn()}
        onRemove={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /^1\. Hoạt động 1: Khởi động/ }));

    expect(onSelect).toHaveBeenCalledWith(0);
  });

  it("adds at the top from the first button and at the end from the last", () => {
    const onAdd = vi.fn();
    render(
      <OutlineV2
        activities={makePlan().activities}
        activeIndex={null}
        onSelect={vi.fn()}
        onAdd={onAdd}
        onRemove={vi.fn()}
      />,
    );

    const addButtons = screen.getAllByRole("button", { name: /^Thêm hoạt động$/ });
    expect(addButtons).toHaveLength(2);

    fireEvent.click(addButtons[0]!);
    expect(onAdd).toHaveBeenCalledWith(0);

    fireEvent.click(addButtons[1]!);
    expect(onAdd).toHaveBeenCalledWith(makePlan().activities.length);
  });

  it("removes an activity from the card menu", () => {
    const onRemove = vi.fn();
    const activities = [...makePlan().activities, { ...makePlan().activities[0]!, id: "hd2", title: "Hoạt động 2: Luyện tập" }];
    render(
      <OutlineV2 activities={activities} activeIndex={null} onSelect={vi.fn()} onAdd={vi.fn()} onRemove={onRemove} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Tùy chọn hoạt động: Hoạt động 1: Khởi động" }));
    fireEvent.click(screen.getByRole("button", { name: "Xóa hoạt động" }));

    expect(onRemove).toHaveBeenCalledWith(0);
  });

  it("refuses to remove the only activity — both schemas require at least one", () => {
    const onRemove = vi.fn();
    render(
      <OutlineV2
        activities={makePlan().activities}
        activeIndex={null}
        onSelect={vi.fn()}
        onAdd={vi.fn()}
        onRemove={onRemove}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Tùy chọn hoạt động: Hoạt động 1: Khởi động" }));
    const remove = screen.getByRole("button", { name: "Xóa hoạt động" }) as HTMLButtonElement;

    expect(remove.disabled).toBe(true);
    fireEvent.click(remove);
    expect(onRemove).not.toHaveBeenCalled();
  });
});
