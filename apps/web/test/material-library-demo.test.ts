// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MaterialLibrary } from "../components/materials/material-library.js";
import { MaterialPreview } from "../components/materials/material-preview.js";
import JSZip from "jszip";
import * as XLSX from "xlsx";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("MaterialLibrary demo mode", () => {
  it("shows demo materials, filters, hides locally, and never calls a write API", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    render(React.createElement(MaterialLibrary, { initialItems: [], demoMode: true }));

    expect(screen.getByText("Kho học liệu minh họa")).toBeTruthy();
    expect(screen.getByText("Toán 3 · Phép cộng trong phạm vi 100.pdf")).toBeTruthy();
    expect(screen.getAllByText("Đã lưu").length).toBeGreaterThanOrEqual(2);
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.change(screen.getByRole("textbox", { name: "Tìm kiếm học liệu" }), { target: { value: "Rubric" } });
    expect(screen.getByText("Rubric đánh giá hoạt động nhóm.docx")).toBeTruthy();
    expect(screen.queryByText("Toán 3 · Phép cộng trong phạm vi 100.pdf")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Xóa Rubric đánh giá hoạt động nhóm.docx" }));
    expect(screen.queryByText("Rubric đánh giá hoạt động nhóm.docx")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("Chọn file học liệu")).toBeNull();
  });

  it("does not offer extraction retry and still exposes metadata editing", async () => {
    const failedItem = {
      id: "00000000-0000-0000-0000-000000000123",
      filename: "Bài cũ.pdf",
      mime_type: "application/pdf",
      size_bytes: 100,
      status: "failed" as const,
      grade_id: null,
      subject_id: null,
      error_code: "no_text_extracted",
      created_at: "2026-08-15T00:00:00.000Z",
      updated_at: "2026-08-15T00:00:00.000Z",
    };
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ items: [failedItem] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    render(React.createElement(MaterialLibrary, {
      initialItems: [failedItem],
      grades: [{ id: 3, name_vi: "Lớp 3" }],
      subjects: [{ id: "11111111-1111-1111-1111-111111111111", name_vi: "Toán" }],
    }));

    expect(screen.queryByRole("button", { name: "Thử lại Bài cũ.pdf" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Chỉnh sửa Bài cũ.pdf" }));
    expect(screen.getByRole("form", { name: "Chỉnh sửa học liệu" })).toBeTruthy();
  });

  it("keeps a subject-only scope visible and searchable without inventing a grade", () => {
    const item = {
      id: "00000000-0000-0000-0000-000000000124",
      filename: "Tài liệu chung.pdf",
      mime_type: "application/pdf",
      size_bytes: 100,
      status: "ready" as const,
      grade_id: null,
      subject_id: "11111111-1111-1111-1111-111111111111",
      error_code: null,
      created_at: "2026-08-15T00:00:00.000Z",
      updated_at: "2026-08-15T00:00:00.000Z",
    };
    render(React.createElement(MaterialLibrary, {
      initialItems: [item],
      subjects: [{ id: item.subject_id, name_vi: "Toán" }],
    }));
    expect(screen.getByText("Toán")).toBeTruthy();
    expect(screen.queryByText("Dùng chung")).toBeNull();
    fireEvent.change(screen.getByRole("textbox", { name: "Tìm kiếm học liệu" }), { target: { value: "Toán" } });
    expect(screen.getByText("Tài liệu chung.pdf")).toBeTruthy();
  });

  it("shows enqueue recovery as an in-progress state instead of an extraction failure", () => {
    render(React.createElement(MaterialLibrary, {
      initialItems: [{
        id: "00000000-0000-0000-0000-000000000125",
        filename: "Đang khôi phục.pdf",
        mime_type: "application/pdf",
        size_bytes: 100,
        status: "failed" as const,
        grade_id: null,
        subject_id: null,
        error_code: "retry_enqueue_pending",
        created_at: "2026-08-15T00:00:00.000Z",
        updated_at: "2026-08-15T00:00:00.000Z",
      }],
    }));
    expect(screen.getAllByText("Đang hoàn tất lưu").length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Thử lại Đang khôi phục.pdf" })).toBeNull();
  });

  it("opens a preview for a file even when text extraction failed", async () => {
    const failedItem = {
      id: "00000000-0000-0000-0000-000000000126",
      filename: "Bài giảng scan.pdf",
      mime_type: "application/pdf",
      size_bytes: 100,
      status: "failed" as const,
      grade_id: null,
      subject_id: null,
      error_code: "no_text_extracted",
      created_at: "2026-08-15T00:00:00.000Z",
      updated_at: "2026-08-15T00:00:00.000Z",
    };
    render(React.createElement(MaterialLibrary, { initialItems: [failedItem] }));

    fireEvent.click(screen.getByRole("button", { name: "Xem trước Bài giảng scan.pdf" }));
    expect(await screen.findByRole("dialog", { name: "Xem trước Bài giảng scan.pdf" })).toBeTruthy();
    expect(screen.queryByText("Hệ thống chưa trích xuất được nội dung, nhưng bạn vẫn có thể xem bản gốc.")).toBeNull();
    expect(screen.getByTitle("Xem trước Bài giảng scan.pdf").getAttribute("src")).toBe(`/api/materials/${failedItem.id}/preview`);
    fireEvent.click(screen.getByRole("button", { name: "Đóng xem trước" }));
    expect(screen.queryByRole("dialog", { name: "Xem trước Bài giảng scan.pdf" })).toBeNull();
  });

  it("keeps a legacy failed row previewable without extraction messaging", () => {
    const item = {
      id: "00000000-0000-0000-0000-000000000130",
      filename: "Bài giảng nhiều trang.pdf",
      mime_type: "application/pdf",
      size_bytes: 100,
      status: "failed" as const,
      grade_id: null,
      subject_id: null,
      error_code: "resource_limit_exceeded",
      created_at: "2026-08-15T00:00:00.000Z",
      updated_at: "2026-08-15T00:00:00.000Z",
    };

    render(React.createElement(MaterialLibrary, { initialItems: [item] }));

    expect(screen.getAllByText("Không lưu được").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Xem trước Bài giảng nhiều trang.pdf" })).toBeTruthy();
  });

  it("keeps the PDF iframe mounted behind a loading state until it finishes loading", () => {
    const item = { id: "00000000-0000-0000-0000-000000000131", filename: "tai-lieu.pdf", mime_type: "application/pdf", status: "ready" as const, error_code: null };
    render(React.createElement(MaterialPreview, { item, onClose: vi.fn() }));

    expect(screen.getByRole("status").textContent).toContain("Đang tải bản xem trước");
    const iframe = screen.getByTitle("Xem trước tai-lieu.pdf");
    expect(iframe).toBeTruthy();
    fireEvent.load(iframe);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("portals the preview dialog to the document body so it is centered in the viewport", () => {
    const item = { id: "00000000-0000-0000-0000-000000000132", filename: "can-giua.pdf", mime_type: "application/pdf", status: "ready" as const, error_code: null };
    render(React.createElement(MaterialPreview, { item, onClose: vi.fn() }));

    const dialog = screen.getByRole("dialog", { name: "Xem trước can-giua.pdf" });
    expect(dialog.parentElement?.parentElement).toBe(document.body);
  });

  it("renders text, DOCX, and spreadsheet previews through the private proxy", async () => {
    const textItem = { id: "00000000-0000-0000-0000-000000000127", filename: "ghi-chu.txt", mime_type: "text/plain", status: "ready" as const, error_code: null };
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("000000000127/preview")) return new Response("Dòng văn bản xem trước");
      const zip = new JSZip();
      zip.file("word/document.xml", "<w:document><w:body><w:p><w:r><w:t>Tài liệu DOCX</w:t></w:r></w:p></w:body></w:document>");
      const bytes = await zip.generateAsync({ type: "uint8array" });
      const body = new Uint8Array(bytes.byteLength);
      body.set(bytes);
      return new Response(body.buffer);
    }));
    const textView = render(React.createElement(MaterialPreview, { item: textItem, onClose: vi.fn() }));
    expect(await screen.findByText("Dòng văn bản xem trước")).toBeTruthy();
    textView.unmount();

    const docxItem = { ...textItem, id: "00000000-0000-0000-0000-000000000128", filename: "giao-an.docx", mime_type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" };
    render(React.createElement(MaterialPreview, { item: docxItem, onClose: vi.fn() }));
    expect(await screen.findByText("Tài liệu DOCX")).toBeTruthy();
    cleanup();

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([["Tên", "Điểm"], ["An", 10]]), "Kết quả");
    const spreadsheetBytes = XLSX.write(workbook, { type: "array", bookType: "xlsx" });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(spreadsheetBytes)));
    const spreadsheetItem = { ...textItem, id: "00000000-0000-0000-0000-000000000129", filename: "diem.xlsx", mime_type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
    render(React.createElement(MaterialPreview, { item: spreadsheetItem, onClose: vi.fn() }));
    expect(await screen.findByText("Kết quả")).toBeTruthy();
    expect(await screen.findByText("An")).toBeTruthy();
  });
});
