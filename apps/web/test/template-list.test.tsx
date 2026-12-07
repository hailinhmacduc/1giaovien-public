// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TemplateList } from "../components/templates/template-list.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const item = {
  id: "11111111-1111-1111-1111-111111111111",
  name: "Mẫu phép cộng",
  description: "Luyện tập",
  grade_id: 3,
  subject_id: "22222222-2222-2222-2222-222222222222",
  subject_name: "Toán",
  duration_minutes: 40,
  input_config: { difficultyLevel: "basic", topic: "Phép cộng" },
  content: null,
  updated_at: "2026-08-15T00:00:00.000Z",
};

describe("TemplateList", () => {
  it("edits a real template through PATCH and keeps its apply link", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: item.id }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    render(React.createElement(TemplateList, { items: [item], subjectNames: { [item.subject_id]: "Toán" }, grades: [{ id: 3, education_level_code: "primary", name_vi: "Lớp 3" }], subjects: [{ id: item.subject_id, name_vi: "Toán" }] }));

    expect(screen.getByRole("link", { name: "Dùng mẫu" }).getAttribute("href")).toBe(`/lessons/new?templateId=${item.id}`);
    fireEvent.click(screen.getByRole("button", { name: `Chỉnh sửa mẫu ${item.name}` }));
    fireEvent.change(screen.getByRole("textbox", { name: "Tên mẫu giáo án" }), { target: { value: "Mẫu phép cộng đã sửa" } });
    fireEvent.click(screen.getByRole("button", { name: "Lưu thay đổi" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(`/api/templates/${item.id}`, expect.objectContaining({ method: "PATCH" })));
    expect(await screen.findByText("Mẫu phép cộng đã sửa")).toBeTruthy();
  });

  it("keeps demo rows local and requires confirmation before deleting a real row", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(React.createElement(TemplateList, { items: [], subjectNames: {}, grades: [], subjects: [] }));

    fireEvent.click(screen.getAllByRole("button", { name: "Dùng mẫu" })[0]!);
    expect(fetchMock).not.toHaveBeenCalled();

    cleanup();
    render(React.createElement(TemplateList, { items: [item], subjectNames: { [item.subject_id]: "Toán" }, grades: [{ id: 3, education_level_code: "primary", name_vi: "Lớp 3" }], subjects: [{ id: item.subject_id, name_vi: "Toán" }] }));
    fireEvent.click(screen.getByRole("button", { name: `Xóa mẫu ${item.name}` }));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Xác nhận xóa mẫu giáo án" })).toBeTruthy();
  });

  it("duplicates with POST and removes a real row only after confirmed DELETE", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: "33333333-3333-3333-3333-333333333333" }), { status: 201 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    render(React.createElement(TemplateList, { items: [item], subjectNames: { [item.subject_id]: "Toán" }, grades: [{ id: 3, education_level_code: "primary", name_vi: "Lớp 3" }], subjects: [{ id: item.subject_id, name_vi: "Toán" }] }));

    fireEvent.click(screen.getByRole("button", { name: `Nhân bản mẫu ${item.name}` }));
    fireEvent.click(screen.getByRole("button", { name: "Tạo bản sao" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/templates", expect.objectContaining({ method: "POST" })));

    fireEvent.click(screen.getByRole("button", { name: `Xóa mẫu ${item.name}` }));
    fireEvent.click(screen.getByRole("button", { name: "Xóa mẫu" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(`/api/templates/${item.id}`, { method: "DELETE" }));
    expect(screen.queryByText(item.name)).toBeNull();
  });

  it("shows field validation and network errors, then permits a recovery attempt", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "invalid_input", issues: ["name: String must contain at least 1 character(s)"] }), { status: 400 }))
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: item.id }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(React.createElement(TemplateList, { items: [item], subjectNames: { [item.subject_id]: "Toán" }, grades: [{ id: 3, education_level_code: "primary", name_vi: "Lớp 3" }], subjects: [{ id: item.subject_id, name_vi: "Toán" }] }));

    fireEvent.click(screen.getByRole("button", { name: `Chỉnh sửa mẫu ${item.name}` }));
    fireEvent.click(screen.getByRole("button", { name: "Lưu thay đổi" }));
    expect((await screen.findByRole("alert")).textContent).toContain("String must contain");

    fireEvent.click(screen.getByRole("button", { name: "Lưu thay đổi" }));
    expect((await screen.findByRole("alert")).textContent).toContain("kiểm tra kết nối");

    fireEvent.click(screen.getByRole("button", { name: "Lưu thay đổi" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(screen.queryByRole("dialog", { name: "Chỉnh sửa mẫu giáo án" })).toBeNull();
  });
});
