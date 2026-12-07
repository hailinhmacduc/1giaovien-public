// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { ImportDialog } from "../components/timetable/import-dialog.js";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const TERM_ID = "term-1";

const RAW_ROWS = [
  { rowNumber: 2, day: "Thứ Hai", period: "Tiết 1", kind: "", title: "Toán", subjectLabel: "Toán", classLabel: "6A1", room: "P.101", note: "" },
  { rowNumber: 3, day: "Thứ Ba", period: "Tiết 2", kind: "", title: "Ngữ văn", subjectLabel: "", classLabel: "6A2", room: "", note: "" },
  { rowNumber: 4, day: "Thứ Chín", period: "Tiết 1", kind: "", title: "Hỏng", subjectLabel: "", classLabel: "", room: "", note: "" },
];

const PLAN = {
  rows: [
    {
      rowNumber: 2, status: "new", conflictsWith: [], errors: [],
      resolved: {
        dayOfWeek: 2, dayLabel: "Thứ Hai", periodId: "p1", periodLabel: "Tiết 1",
        kind: "lesson", title: "Toán", subjectLabel: "Toán", classLabel: "6A1", room: "P.101", note: null,
      },
    },
    {
      rowNumber: 3, status: "conflict",
      conflictsWith: [{ entryId: "old-1", title: "Văn cũ", classLabel: "6A2" }], errors: [],
      resolved: {
        dayOfWeek: 3, dayLabel: "Thứ Ba", periodId: "p2", periodLabel: "Tiết 2",
        kind: "lesson", title: "Ngữ văn", subjectLabel: null, classLabel: "6A2", room: null, note: null,
      },
    },
    {
      rowNumber: 4, status: "error", resolved: null, conflictsWith: [],
      errors: ["Thứ không hợp lệ: Thứ Chín."],
    },
  ],
  summary: { total: 3, newCount: 1, conflictCount: 1, errorCount: 1 },
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function pickFile(name = "tkb.xlsx") {
  const input = screen.getByLabelText("Chọn file Excel") as HTMLInputElement;
  const file = new File([new Uint8Array([1, 2, 3])], name);
  fireEvent.change(input, { target: { files: [file] } });
  return file;
}

/** Chooses a file and walks through the preview step, leaving the table on screen. */
async function reachPreview() {
  render(<ImportDialog termId={TERM_ID} onClose={vi.fn()} />);
  pickFile();
  fireEvent.click(screen.getByRole("button", { name: "Xem trước" }));
  await screen.findByText("3 dòng: 1 thêm mới, 1 trùng, 1 lỗi");
}

describe("ImportDialog", () => {
  it("offers the template download for this very term before anything is uploaded", () => {
    render(<ImportDialog termId={TERM_ID} onClose={vi.fn()} />);
    const link = screen.getByRole("link", { name: "Tải mẫu Excel" }) as HTMLAnchorElement;
    expect(link.getAttribute("href")).toBe(`/api/timetable/import/template?term=${TERM_ID}`);
    expect(link.hasAttribute("download")).toBe(true);
  });

  it("shows every row of the preview with its own status", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json({ plan: PLAN, rows: RAW_ROWS }));
    await reachPreview();

    expect(screen.getByText("Thêm mới")).toBeTruthy();
    expect(screen.getByText("Đã có tiết: Văn cũ")).toBeTruthy();
    expect(screen.getByText("Thứ không hợp lệ: Thứ Chín.")).toBeTruthy();
    // Dòng lỗi vẫn hiện dữ liệu thô để giáo viên biết phải sửa dòng nào.
    expect(screen.getByText("Hỏng")).toBeTruthy();
  });

  it("names every lesson already in a slot, so ticking \"Đè lên\" is an informed choice", async () => {
    // Một ô có thể đang chứa nhiều tiết; nêu thiếu thì giáo viên tích "Đè lên"
    // mà không biết mình đang xoá những gì.
    const crowded = {
      ...PLAN,
      rows: PLAN.rows.map((row) => (row.rowNumber === 3 ? {
        ...row,
        conflictsWith: [
          { entryId: "old-1", title: "Dạy bù Hoá", classLabel: "9A" },
          { entryId: "old-2", title: "Ôn tập", classLabel: null },
        ],
      } : row)),
    };
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json({ plan: crowded, rows: RAW_ROWS }));
    await reachPreview();

    expect(screen.getByText("Đã có 2 tiết: Dạy bù Hoá, Ôn tập")).toBeTruthy();
  });

  it("leaves every overwrite box unticked, so an import never destroys a lesson by default", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json({ plan: PLAN, rows: RAW_ROWS }));
    await reachPreview();

    const box = screen.getByRole("checkbox", { name: "Đè lên dòng 3" }) as HTMLInputElement;
    expect(box.checked).toBe(false);
  });

  it("sends only the ticked rows as overwrites, alongside the raw rows the server re-plans", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(json({ plan: PLAN, rows: RAW_ROWS }));
    await reachPreview();

    fireEvent.click(screen.getByRole("checkbox", { name: "Đè lên dòng 3" }));
    fetchMock.mockResolvedValue(json({ created: 1, overwritten: 1, skipped: 0, errors: 1 }));
    fireEvent.click(screen.getByRole("button", { name: "Nhập vào thời khoá biểu" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const call = fetchMock.mock.calls[1];
    if (!call) throw new Error("expected a second fetch for the commit step");
    expect(call[0]).toBe("/api/timetable/import/commit");
    expect(JSON.parse(String((call[1] as RequestInit).body))).toEqual({
      termId: TERM_ID, rows: RAW_ROWS, overwriteRowNumbers: [3],
    });

    expect(await screen.findByText("Đã thêm 1 tiết, đè 1 tiết, bỏ qua 0 dòng.")).toBeTruthy();
  });

  it("ticks and unticks every clashing row at once", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json({ plan: PLAN, rows: RAW_ROWS }));
    await reachPreview();

    fireEvent.click(screen.getByRole("button", { name: "Chọn đè tất cả" }));
    expect((screen.getByRole("checkbox", { name: "Đè lên dòng 3" }) as HTMLInputElement).checked).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Bỏ chọn tất cả" }));
    expect((screen.getByRole("checkbox", { name: "Đè lên dòng 3" }) as HTMLInputElement).checked).toBe(false);
  });

  it("keeps the dialog open and keeps the ticked rows when the server rejects the commit", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(json({ plan: PLAN, rows: RAW_ROWS }));
    const onClose = vi.fn();
    render(<ImportDialog termId={TERM_ID} onClose={onClose} />);
    pickFile();
    fireEvent.click(screen.getByRole("button", { name: "Xem trước" }));
    await screen.findByText("3 dòng: 1 thêm mới, 1 trùng, 1 lỗi");

    fireEvent.click(screen.getByRole("checkbox", { name: "Đè lên dòng 3" }));
    fetchMock.mockResolvedValue(json({ error: "internal_error" }, 500));
    fireEvent.click(screen.getByRole("button", { name: "Nhập vào thời khoá biểu" }));

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    // Bảng xem trước và ô đã tích vẫn nguyên, để giáo viên bấm lại được ngay.
    expect(screen.getByText("3 dòng: 1 thêm mới, 1 trùng, 1 lỗi")).toBeTruthy();
    expect((screen.getByRole("checkbox", { name: "Đè lên dòng 3" }) as HTMLInputElement).checked).toBe(true);
  });

  it("explains a rejected upload in the teacher's own words without closing", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch")
      .mockResolvedValue(json({ error: "missing_columns" }, 400));
    const onClose = vi.fn();
    render(<ImportDialog termId={TERM_ID} onClose={onClose} />);
    pickFile();
    fireEvent.click(screen.getByRole("button", { name: "Xem trước" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(await screen.findByText(/thiếu cột bắt buộc/i)).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("does not call the server until a file has been chosen", () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    render(<ImportDialog termId={TERM_ID} onClose={vi.fn()} />);
    const button = screen.getByRole("button", { name: "Xem trước" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
