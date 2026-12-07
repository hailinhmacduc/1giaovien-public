// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

import { AttentionBoard } from "../components/homeroom/attention-board.js";

beforeEach(() => { vi.stubGlobal("React", React); });
afterEach(cleanup);

const baseCase = {
  id: "case-1",
  student_id: "s-1",
  student_name: "Trần Hữu Dũng",
  gender: "male",
  risk_score: 78,
  risk_level: "high",
  reasons: [{ detail: "Nghỉ nhiều", points: 18 }],
  status: "monitoring",
  last_action: "status_change",
};

describe("Cần chú ý — mục “Đã làm gì”", () => {
  it("hiện ghi chú của từng lần can thiệp, mới trước", () => {
    render(
      <AttentionBoard
        classId="c1"
        initialCases={[{
          ...baseCase,
          interventions: [
            { id: "i2", action_type: "status_change", note: "Đã xếp em lên bàn hai.", status_from: "monitoring", status_to: "monitoring", performed_at: "2026-09-12T09:30:00.000Z" },
            { id: "i1", action_type: "status_change", note: "Gọi điện trao đổi với mẹ em.", status_from: "detected", status_to: "monitoring", performed_at: "2026-09-08T09:30:00.000Z" },
          ],
        }]}
      />,
    );
    expect(screen.getByText("Đã xếp em lên bàn hai.")).toBeTruthy();
    expect(screen.getByText("Gọi điện trao đổi với mẹ em.")).toBeTruthy();
  });

  it("can thiệp không ghi chú thì nói rõ đã chuyển sang trạng thái nào", () => {
    render(
      <AttentionBoard
        classId="c1"
        initialCases={[{
          ...baseCase,
          interventions: [{ id: "i1", action_type: "status_change", note: null, status_from: "detected", status_to: "intervening", performed_at: "2026-09-08T09:30:00.000Z" }],
        }]}
      />,
    );
    expect(screen.getByText("Chuyển sang “Đang can thiệp”")).toBeTruthy();
  });

  it("chưa có can thiệp nào thì nói thẳng, không để trống", () => {
    render(<AttentionBoard classId="c1" initialCases={[{ ...baseCase, interventions: [] }]} />);
    expect(screen.getByText("Chưa ghi lần can thiệp nào cho em này.")).toBeTruthy();
  });
});
