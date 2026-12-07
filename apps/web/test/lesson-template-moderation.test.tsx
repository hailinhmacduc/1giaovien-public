/** @vitest-environment jsdom */
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ModerationQueue } from "../components/templates/moderation-queue.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("opens a pending revision and records an approve action", async () => {
  const revision = {
    revisionId: "rev-1", templateId: "tpl-1", revisionNo: 2, title: "Phép cộng phân số", educationLevel: "PRIMARY", grade: 4, subjectId: "subject-1", durationMinutes: 40, status: "PENDING_REVIEW", templateStatus: "PENDING_REVIEW", contributorName: "Lê Quốc Hưng", sourceType: "LESSON_PLAN", sourceFileName: null, aiPrecheck: { decision: "FLAG", summary: "Cần moderator kiểm tra.", flags: [{ code: "privacy", severity: "MEDIUM", message: "Kiểm tra dữ liệu cá nhân" }] }, moderationSummary: null, submittedAt: "2026-08-28T00:00:00.000Z", hasPublishedPointer: false,
  };
  const fetchMock = vi.fn().mockImplementation((input: RequestInfo | URL) => String(input).includes("/api/admin/template-revisions/rev-1/approve") ? Promise.resolve(new Response(JSON.stringify({ status: "PUBLISHED" }), { status: 200 })) : Promise.resolve(new Response(JSON.stringify({ items: [revision] }), { status: 200 })));
  vi.stubGlobal("fetch", fetchMock);
  render(<ModerationQueue />);
  expect(await screen.findByText("Phép cộng phân số")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Xem nội dung" }));
  expect(screen.getByRole("dialog", { name: "Review Phép cộng phân số" })).toBeTruthy();
  fireEvent.change(screen.getByRole("textbox", { name: "Ghi chú review" }), { target: { value: "Đã đối chiếu nội dung." } });
  fireEvent.click(screen.getByRole("button", { name: /Duyệt & xuất bản/ }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/admin/template-revisions/rev-1/approve", expect.objectContaining({ method: "POST", body: JSON.stringify({ note: "Đã đối chiếu nội dung." }) })));
});

describe("hậu kiểm mẫu đang công khai", () => {
  function mount(items: unknown[], onDelete?: (url: string) => Response) {
    const fetchMock = vi.fn().mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === "DELETE") return Promise.resolve(onDelete ? onDelete(url) : new Response(JSON.stringify({ mode: "DELETE" }), { status: 200 }));
      return Promise.resolve(new Response(JSON.stringify({ items }), { status: 200, headers: { "content-type": "application/json" } }));
    });
    vi.stubGlobal("fetch", fetchMock);
    render(React.createElement(ModerationQueue));
    return fetchMock;
  }

  const published = {
    revisionId: "rev-1", templateId: "tpl-1", revisionNo: 1, title: "Mẫu sai môn",
    educationLevel: "PRIMARY", grade: 2, subjectId: "s1", durationMinutes: 45,
    status: "PUBLISHED", templateStatus: "PUBLISHED", contributorName: "Cô Lan",
    sourceType: "LESSON_PLAN", sourceFileName: null, aiPrecheck: null, moderationSummary: null,
    submittedAt: null, hasPublishedPointer: true,
  };

  it("mặc định mở danh sách mẫu đang công khai chứ không phải hàng đợi trống", async () => {
    // Chia sẻ là publish thẳng nên PENDING_REVIEW gần như luôn rỗng.
    const fetchMock = mount([published]);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("status=PUBLISHED")));
    expect(screen.getByRole("tab", { name: "Đang công khai" }).getAttribute("aria-selected")).toBe("true");
    expect(await screen.findByRole("button", { name: /Gỡ khỏi thư viện/ })).toBeTruthy();
  });

  it("cho kiểm duyệt viên gỡ hoặc xóa mẫu, và cảnh báo đủ hậu quả", async () => {
    mount([published]);
    fireEvent.click(await screen.findByRole("button", { name: /Xóa hẳn/ }));
    const dialog = await screen.findByRole("dialog", { name: "Xóa hẳn mẫu giáo án này?" });
    expect(dialog.textContent).toContain("không khôi phục được");
    expect(dialog.textContent).toContain("vẫn còn nguyên");
  });

  it("nói rõ khi mẫu đã có người dùng nên không xóa hẳn được", async () => {
    mount([published], () => new Response(JSON.stringify({ error: "template_in_use" }), { status: 409, headers: { "content-type": "application/json" } }));
    fireEvent.click(await screen.findByRole("button", { name: /Xóa hẳn/ }));
    const dialog = await screen.findByRole("dialog", { name: "Xóa hẳn mẫu giáo án này?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Xóa hẳn" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Gỡ khỏi thư viện");
  });
});
