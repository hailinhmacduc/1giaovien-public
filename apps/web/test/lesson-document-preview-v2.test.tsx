// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import type { LessonPlanV2 } from "@soanday/ai-contracts";
import { LessonDocumentPreview } from "../components/editor/lesson-document-preview.js";

afterEach(() => {
  cleanup();
});

const plan: LessonPlanV2 = {
  schemaVersion: "lesson-plan-v2",
  metadata: {
    title: "Phép cộng trong phạm vi 100",
    grade: 3,
    subject: "Toán",
    durationMinutes: 40,
  },
  objectives: {
    knowledge: ["Nhận biết phép cộng có nhớ trong phạm vi 100."],
    competencies: {
      general: [{ name: "Tự chủ và tự học", text: "Tự giác hoàn thành nhiệm vụ học tập." }],
      specific: [{ name: "Tư duy và lập luận toán học", text: "Giải thích được cách đặt tính." }],
    },
    qualities: [{ name: "Chăm chỉ", text: "Tích cực tham gia hoạt động học tập." }],
  },
  materials: {
    teacher: ["Bảng phụ", "Que tính"],
    students: ["Sách giáo khoa", "Vở bài tập"],
  },
  activities: [
    {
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
      sourceRefs: [],
    },
  ],
  citations: [{ ref: "T1", sourceId: "00000000-0000-0000-0000-000000000001", chunkId: "00000000-0000-0000-0000-000000000002", pageStart: 48, pageEnd: 48 }],
  assumptions: [],
};

describe("LessonDocumentPreview (v2 / 5512)", () => {
  it("renders the 5512 objectives, materials, and activity organization steps", () => {
    render(<LessonDocumentPreview content={plan} />);

    expect(screen.getByText("1. Về kiến thức")).toBeTruthy();
    expect(screen.getByText("3. Về phẩm chất")).toBeTruthy();
    expect(screen.getByText("d) Tổ chức thực hiện")).toBeTruthy();
    expect(screen.getByText(/Chuyển giao nhiệm vụ/)).toBeTruthy();
    expect(screen.getByText(/Thực hiện nhiệm vụ/)).toBeTruthy();
    expect(screen.getByText(/Báo cáo, thảo luận/)).toBeTruthy();
    expect(screen.getByText(/Kết luận, nhận định/)).toBeTruthy();
    expect(screen.getByText("Nguồn SGK đã kiểm chứng")).toBeTruthy();
    expect(screen.getByText("T1 · tr. 48")).toBeTruthy();
  });

  it("labels 'Năng lực chung' and 'Năng lực đặc thù' separately, each with its own item", () => {
    render(<LessonDocumentPreview content={plan} />);

    expect(screen.getByText("Năng lực chung:")).toBeTruthy();
    expect(screen.getByText("Năng lực đặc thù:")).toBeTruthy();
    expect(screen.getByText(/Tự chủ và tự học/)).toBeTruthy();
    expect(screen.getByText(/Tư duy và lập luận toán học/)).toBeTruthy();
  });
});
