/** @vitest-environment jsdom */
import React from "react";
import { cleanup, fireEvent, render as renderUi, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ContributionWizard } from "../components/templates/contribution-wizard.js";
import { MyContributions } from "../components/templates/my-contributions.js";
import { queryKeys } from "../lib/client-data/query-keys.js";

const subjectId = "11111111-1111-4111-8111-111111111111";
const lessonId = "22222222-2222-4222-8222-222222222222";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function render(ui: React.ReactElement, providedClient?: QueryClient) {
  const queryClient = providedClient ?? new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return { queryClient, ...renderUi(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>) };
}

describe("lesson template contribution screens", () => {
  it("walks an in-app lesson through metadata, declarations, and submit", async () => {
    const fetchMock = vi.fn().mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/lesson-plans")) return Promise.resolve(response({ items: [{ id: lessonId, title: "Phép cộng phân số", grade_id: 4, subject_id: subjectId, duration_minutes: 40 }] }));
      if (url.includes("/api/lesson-templates?")) return Promise.resolve(response({ taxonomy: { levels: [], grades: [{ id: 4, educationLevel: "PRIMARY", nameVi: "Lớp 4" }], subjects: [{ id: subjectId, nameVi: "Toán", slug: "toan" }], gradeSubjects: [{ gradeId: 4, subjectId, educationLevel: "PRIMARY", curriculumVersion: "default" }] } }));
      if (url.endsWith("/api/lesson-template-contributions") && init?.method === "POST") return Promise.resolve(response({ template_id: "33333333-3333-4333-8333-333333333333", revision_id: "44444444-4444-4444-8444-444444444444" }, 201));
      if (url.endsWith("/api/lesson-template-contributions")) return Promise.resolve(response({ items: [], quota: { used: 2, limit: 10, periodStart: "2026-08-01" } }));
      if (url.endsWith("/submit")) return Promise.resolve(response({ status: "PUBLISHED", visibility: "PUBLIC", quota: { used: 3, limit: 10, periodStart: "2026-08-01" } }));
      return Promise.resolve(response({}));
    });
    vi.stubGlobal("fetch", fetchMock);
    const { queryClient } = render(<ContributionWizard />);
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    fireEvent.change(await screen.findByRole("combobox", { name: "Giáo án nguồn" }), { target: { value: lessonId } });
    fireEvent.click(screen.getByRole("button", { name: "Tiếp tục" }));
    expect(await screen.findByRole("heading", { name: "Xác nhận thông tin giáo án" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Xem lại" }));
    expect(await screen.findByRole("heading", { name: "Xem lại trước khi chia sẻ" })).toBeTruthy();
    expect(screen.getByText("Toán · Lớp 4")).toBeTruthy();
    expect(screen.queryByText(`${subjectId} · Lớp 4`)).toBeNull();
    for (const label of ["Tôi có quyền chia sẻ tài liệu này.", "Tôi đã loại bỏ dữ liệu cá nhân học sinh.", "Tôi đồng ý quy định cộng đồng và trách nhiệm chia sẻ."]) fireEvent.click(screen.getByLabelText(label));
    fireEvent.click(screen.getByRole("button", { name: /Chia sẻ ngay/ }));
    expect(await screen.findByRole("heading", { name: "Đã chia sẻ giáo án" })).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/api/lesson-template-contributions/33333333-3333-4333-8333-333333333333/submit"), expect.objectContaining({ method: "POST" }));
    expect(initFor(fetchMock, "/api/lesson-template-contributions", "POST")).toMatchObject({ method: "POST" });
    expect(invalidate).toHaveBeenCalledWith(expect.objectContaining({ queryKey: queryKeys.lessonTemplateContributions }));
    expect(invalidate).toHaveBeenCalledWith(expect.objectContaining({ queryKey: queryKeys.lessonTemplatesRoot }));
  });

  it("loads private contributions and filters by moderation state", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response({ items: [{ id: "tpl-1", title: "Bài chia sẻ", status: "PUBLISHED", visibility: "PUBLIC", educationLevel: "PRIMARY", grade: 4, subjectId, durationMinutes: 40, revisionId: "rev-1", revisionNo: 1, revisionStatus: "PUBLISHED", currentPublishedRevisionId: "rev-1" }], quota: { used: 1, limit: 10, periodStart: "2026-08-01" } })));
    render(<MyContributions />);
    expect(await screen.findByText("Bài chia sẻ")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: /Đã chia sẻ/ }));
    expect(screen.getAllByText("Đã chia sẻ").length).toBeGreaterThan(0);
    expect(screen.queryByText(/AI|moderator|Chờ duyệt/u)).toBeNull();
  });

  it("reuses the private contribution list while background refresh is pending", () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(queryKeys.lessonTemplateContributions, {
      items: [{ id: "tpl-cached", title: "Giáo án đã tải", status: "DRAFT", visibility: "PRIVATE", educationLevel: "PRIMARY", grade: 4, subjectId, durationMinutes: 40, revisionId: "rev-1", revisionNo: 1, revisionStatus: "DRAFT" }],
      quota: { used: 1, limit: 10 },
    });

    render(<MyContributions />, queryClient);

    expect(screen.getByText("Giáo án đã tải")).toBeTruthy();
  });

  it("keeps contribution taxonomy separate from the full template-library DTO", async () => {
    const libraryKey = queryKeys.lessonTemplates({ tab: "POPULAR", sort: "POPULAR", limit: 1 });
    const fullLibraryDto = {
      items: [{ id: "library-template", title: "Mẫu thư viện" }],
      taxonomy: {
        levels: [{ code: "PRIMARY", nameVi: "Tiểu học" }],
        grades: [{ id: 4, educationLevel: "PRIMARY", nameVi: "Lớp 4" }],
        subjects: [{ id: subjectId, nameVi: "Toán", slug: "toan" }],
        gradeSubjects: [],
      },
      next_cursor: "library-next-page",
    };
    const contributionTaxonomy = {
      levels: [{ code: "PRIMARY", nameVi: "Tiểu học" }],
      subjects: [{ id: subjectId, nameVi: "Toán" }],
    };
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(libraryKey, fullLibraryDto);
    const fetchMock = vi.fn().mockImplementation((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/lesson-templates?")) return Promise.resolve(response({ taxonomy: contributionTaxonomy }));
      return Promise.resolve(response({ items: [], quota: { used: 0, limit: 10 } }));
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<MyContributions />, queryClient);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/lesson-templates?limit=1"));
    await waitFor(() => expect(queryClient.getQueryData(libraryKey)).toEqual(fullLibraryDto));
    expect(queryClient.getQueryData(queryKeys.lessonTemplateTaxonomy)).toEqual(contributionTaxonomy);
  });
});

function initFor(fetchMock: ReturnType<typeof vi.fn>, suffix: string, method?: string): RequestInit | undefined {
  const call = fetchMock.mock.calls.find(([input, init]) => String(input).endsWith(suffix) && (!method || (init as RequestInit | undefined)?.method === method));
  return call?.[1] as RequestInit | undefined;
}

describe("contribution wizard error surfacing", () => {
  it("never shows a raw API code when sharing fails", async () => {
    const fetchMock = vi.fn().mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/lesson-plans")) return Promise.resolve(response({ items: [{ id: lessonId, title: "Phép cộng phân số", grade_id: 4, subject_id: subjectId, duration_minutes: 40 }] }));
      if (url.includes("/api/lesson-templates?")) return Promise.resolve(response({ taxonomy: { levels: [], grades: [{ id: 4, educationLevel: "PRIMARY", nameVi: "Lớp 4" }], subjects: [{ id: subjectId, nameVi: "Toán", slug: "toan" }], gradeSubjects: [{ gradeId: 4, subjectId, educationLevel: "PRIMARY", curriculumVersion: "default" }] } }));
      if (url.endsWith("/api/lesson-template-contributions") && init?.method === "POST") return Promise.resolve(response({ template_id: "33333333-3333-4333-8333-333333333333", revision_id: "44444444-4444-4444-8444-444444444444" }, 201));
      if (url.endsWith("/api/lesson-template-contributions")) return Promise.resolve(response({ items: [], quota: { used: 0, limit: 10 } }));
      if (url.endsWith("/submit")) return Promise.resolve(response({ error: "internal_error" }, 500));
      return Promise.resolve(response({}));
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<ContributionWizard />);
    const source = await screen.findByLabelText("Giáo án nguồn");
    fireEvent.change(source, { target: { value: lessonId } });
    fireEvent.click(screen.getByRole("button", { name: "Tiếp tục" }));
    fireEvent.click(await screen.findByRole("button", { name: "Xem lại" }));
    for (const label of ["Tôi có quyền chia sẻ tài liệu này.", "Tôi đã loại bỏ dữ liệu cá nhân học sinh.", "Tôi đồng ý quy định cộng đồng và trách nhiệm chia sẻ."]) {
      fireEvent.click(await screen.findByLabelText(label));
    }
    fireEvent.click(screen.getByRole("button", { name: "Chia sẻ ngay" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("Chưa chia sẻ được giáo án. Vui lòng thử lại sau ít phút.");
    expect(alert.textContent).not.toContain("internal_error");
  });

  it("does not claim the account has no lesson plans while the list is loading", () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    render(<ContributionWizard />);
    expect(screen.getByText("Đang tải danh sách giáo án của bạn…")).toBeTruthy();
    expect(screen.queryByText("Chưa có giáo án phù hợp trong tài khoản này.")).toBeNull();
  });
});

describe("kho đóng góp — trạng thái và nhãn", () => {
  const archived = {
    id: "tpl-archived", title: "BG1", status: "ARCHIVED", visibility: "PRIVATE",
    educationLevel: "PRIMARY", grade: 2, subjectId: subjectId, durationMinutes: 45,
    // Archiving deliberately leaves the published revision alone.
    revisionId: "rev-a", revisionNo: 1, revisionStatus: "PUBLISHED", summary: "Đồ dùng trong gia đình.",
  };
  const published = { ...archived, id: "tpl-published", title: "Ước và bội", status: "PUBLISHED", visibility: "PUBLIC" };

  function mountList(items: unknown[], extra: Record<string, unknown> = {}) {
    vi.stubGlobal("fetch", vi.fn().mockImplementation((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/lesson-templates?")) return Promise.resolve(response({ taxonomy: { levels: [{ code: "PRIMARY", nameVi: "Tiểu học" }], subjects: [{ id: subjectId, nameVi: "Công nghệ" }] } }));
      return Promise.resolve(response({ items, quota: { used: 1, limit: 10 } }));
    }));
    return render(<MyContributions {...extra} />);
  }

  it("xếp mẫu đã lưu trữ vào Đã lưu trữ và không đếm trùng sang Đã chia sẻ", async () => {
    mountList([archived, published]);
    // Archiving keeps the published revision, so the row used to report itself as
    // both "Đã chia sẻ" and "Đã lưu trữ" — 1 + 1 for a single template.
    const sharedTab = await screen.findByRole("tab", { name: /Đã chia sẻ/ });
    const archivedTab = await screen.findByRole("tab", { name: /Đã lưu trữ/ });
    expect(sharedTab.textContent).toBe("Đã chia sẻ1");
    expect(archivedTab.textContent).toBe("Đã lưu trữ1");
  });

  it("hiện tên môn và cấp học thay vì uuid với mã enum", async () => {
    mountList([published], { initialItemId: "tpl-published" });
    expect(await screen.findByText("Công nghệ")).toBeTruthy();
    expect(screen.getByText("Tiểu học")).toBeTruthy();
    expect(screen.queryByText(subjectId)).toBeNull();
    expect(screen.queryByText("PRIMARY")).toBeNull();
  });

  it("có đường quay lại Thư viện chia sẻ và nói rõ hành động gỡ chia sẻ", async () => {
    mountList([published], { initialItemId: "tpl-published" });
    const back = await screen.findByRole("link", { name: /Quay lại Thư viện chia sẻ/ });
    expect(back.getAttribute("href")).toBe("/templates");
    expect(await screen.findByRole("button", { name: /Gỡ khỏi thư viện/ })).toBeTruthy();
    expect(screen.getByText("Đang công khai trong thư viện")).toBeTruthy();
  });
});

describe("nguồn chia sẻ", () => {
  it("không mời giáo viên tải file khi hệ thống chưa đọc được file thành giáo án", async () => {
    // submitContribution từ chối revision pending_parse bằng invalid_source, và không có
    // worker nào chuyển PDF/DOCX thành LessonPlanV1, nên lựa chọn này là ngõ cụt.
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response({ items: [], quota: { used: 0, limit: 10 } })));
    render(<ContributionWizard />);
    expect(screen.queryByRole("button", { name: /Tải PDF hoặc DOCX/ })).toBeNull();
    expect(screen.getByText("Sắp có")).toBeTruthy();
  });
});

describe("mở thẳng link chi tiết", () => {
  it("không nháy bảng thống kê 0 trong lúc tải", () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    render(<MyContributions initialItemId="tpl-x" />);
    expect(screen.getByText("Đang tải giáo án…")).toBeTruthy();
    expect(screen.queryByRole("tab", { name: /Tất cả/ })).toBeNull();
  });
});

describe("xóa đóng góp", () => {
  const published = {
    id: "tpl-del", title: "Ước và bội", status: "PUBLISHED", visibility: "PUBLIC",
    educationLevel: "PRIMARY", grade: 2, subjectId, durationMinutes: 45,
    revisionId: "rev-d", revisionNo: 1, revisionStatus: "PUBLISHED", summary: "Mô tả.",
  };

  function mountDetail(onDelete: (url: string, init?: RequestInit) => Response) {
    vi.stubGlobal("fetch", vi.fn().mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === "DELETE") return Promise.resolve(onDelete(url, init));
      if (url.includes("/api/lesson-templates?")) return Promise.resolve(response({ taxonomy: { levels: [], subjects: [] } }));
      return Promise.resolve(response({ items: [published], quota: { used: 1, limit: 10 } }));
    }));
    return render(<MyContributions initialItemId="tpl-del" />);
  }

  it("cảnh báo đủ hậu quả trước khi xóa", async () => {
    mountDetail(() => response({ deleted: true }));
    fireEvent.click(await screen.findByRole("button", { name: /Xóa/ }));
    const dialog = await screen.findByRole("dialog", { name: "Xóa hẳn giáo án này?" });
    expect(dialog.textContent).toContain("Không khôi phục được");
    expect(dialog.textContent).toContain("vẫn còn nguyên");
    expect(dialog.textContent).toContain("không được hoàn lại");
  });

  it("nói rõ vì sao không xóa được khi mẫu đã có người dùng", async () => {
    mountDetail(() => new Response(JSON.stringify({ error: "template_in_use" }), { status: 409, headers: { "content-type": "application/json" } }));
    fireEvent.click(await screen.findByRole("button", { name: /Xóa/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Xóa hẳn" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("đã có thầy cô khác dùng");
    expect(alert.textContent).toContain("Gỡ khỏi thư viện");
  });
});
