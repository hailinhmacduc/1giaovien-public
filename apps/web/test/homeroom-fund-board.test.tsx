// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { FundBoard } from "../components/homeroom/fund-board.js";
import type { FundView } from "../lib/homeroom/fund.js";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }) }));

const view: FundView = {
  class_id: "class-1",
  items: [{ id: "i1", name: "Quỹ lớp HK1", amount: 200000, due_date: null, note: null }],
  rows: [
    { student_id: "s1", full_name: "Nguyễn Thị Vân Anh", student_code: "8A3-01", paid: { i1: 0 }, totalPaid: 0, totalDue: 200000, outstanding: 200000 },
    { student_id: "s2", full_name: "Lê Gia Bảo", student_code: "8A3-03", paid: { i1: 0 }, totalPaid: 0, totalDue: 200000, outstanding: 200000 },
  ],
  totalExpected: 400000,
  totalCollected: 0,
};

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.stubGlobal("React", React);
  fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ ok: true }) }));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("bảng thu quỹ", () => {
  it("Tab qua ô không đổi số thì không ghi gì — tránh tạo giao dịch 'đã nộp 0đ' cho cả lớp", async () => {
    render(React.createElement(FundBoard, { classId: "class-1", initial: view }));
    const cell = screen.getByLabelText("Quỹ lớp HK1 của Lê Gia Bảo");

    await act(async () => { fireEvent.focusOut(cell); });

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("đổi số thì vẫn ghi bình thường", async () => {
    render(React.createElement(FundBoard, { classId: "class-1", initial: view }));
    const cell = screen.getByLabelText("Quỹ lớp HK1 của Nguyễn Thị Vân Anh");

    await act(async () => {
      fireEvent.change(cell, { target: { value: "200000" } });
      fireEvent.focusOut(cell);
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse((fetchMock.mock.calls[0]![1] as { body: string }).body);
    expect(body).toMatchObject({ action: "pay", student_id: "s1", paid_amount: 200000 });
  });

  it("gõ lại đúng số đang có cũng không ghi thừa", async () => {
    render(React.createElement(FundBoard, { classId: "class-1", initial: view }));
    const cell = screen.getByLabelText("Quỹ lớp HK1 của Lê Gia Bảo");

    await act(async () => {
      fireEvent.change(cell, { target: { value: "0" } });
      fireEvent.focusOut(cell);
    });

    expect(fetchMock).not.toHaveBeenCalled();
  });
});
