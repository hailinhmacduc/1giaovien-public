/** @vitest-environment jsdom */
import React from "react";
import { fireEvent, render as renderUi, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup } from "@testing-library/react";
import type { LessonTemplateListItem } from "@soanday/domain";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { LessonTemplateLibraryPage } from "../components/templates/library-page.js";
import { queryKeys } from "../lib/client-data/query-keys.js";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

const subjectId = "11111111-1111-1111-1111-111111111111";
const items: LessonTemplateListItem[] = [{
  id: "tpl-1",
  sourceType: "COMMUNITY",
  status: "PUBLISHED",
  visibility: "PUBLIC",
  educationLevel: "PRIMARY",
  grade: 4,
  subjectId,
  subjectName: "Toán",
  title: "Phép cộng phân số",
  summary: "Giúp học sinh nhận biết và vận dụng quy tắc cộng phân số.",
  topic: "Phân số",
  durationMinutes: 40,
  hasSlide: true,
  useCount: 12,
  saveCount: 8,
  contributor: { displayName: "Lê Quốc Hưng", badge: "Huy hiệu đóng góp" },
}];
const taxonomy = {
  levels: [{ code: "PRIMARY", nameVi: "Tiểu học" }, { code: "LOWER_SECONDARY", nameVi: "THCS" }, { code: "UPPER_SECONDARY", nameVi: "THPT" }],
  grades: [{ id: 4, educationLevel: "PRIMARY", nameVi: "Lớp 4" }, { id: 7, educationLevel: "LOWER_SECONDARY", nameVi: "Lớp 7" }],
  subjects: [{ id: subjectId, nameVi: "Toán", slug: "toan" }],
  gradeSubjects: [{ gradeId: 4, subjectId, educationLevel: "PRIMARY", curriculumVersion: "default" }],
};

function testQueryClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
}

function render(ui: React.ReactElement, queryClient = testQueryClient()) {
  return { queryClient, ...renderUi(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>) };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

beforeEach(() => {
  vi.restoreAllMocks();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ items, next_cursor: null, taxonomy }) }));
});

afterEach(() => cleanup());

describe("lesson template library page", () => {
  it("renders cached results while a delayed background revalidation is pending", async () => {
    const query = { tab: "POPULAR" as const, sort: "POPULAR" as const, limit: 24 };
    const cached = [{ ...items[0]!, title: "Giáo án đã tải" }];
    const pending = deferred<Response>();
    vi.mocked(fetch).mockImplementation(async (input) => {
      if (String(input).startsWith("/api/lesson-templates?")) return pending.promise;
      if (String(input) === "/api/lesson-templates/saved") return new Response(JSON.stringify({ template_ids: [] }), { status: 200 });
      return new Response(JSON.stringify({ items: [], quota: { used: 0, limit: 10 } }), { status: 200 });
    });
    const queryClient = testQueryClient();
    queryClient.setQueryData(queryKeys.lessonTemplates(query), { items: cached, next_cursor: null, taxonomy });

    render(<LessonTemplateLibraryPage initialQuery={query} />, queryClient);

    expect(screen.getByText("Giáo án đã tải")).toBeTruthy();
    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/lesson-templates?tab=POPULAR&sort=POPULAR&limit=24"));
    pending.resolve(new Response(JSON.stringify({ items, next_cursor: null, taxonomy }), { status: 200 }));
  });

  it("does not show results from another filter while the next filter is loading", async () => {
    const query = { tab: "POPULAR" as const, sort: "POPULAR" as const, limit: 24 };
    const pending = deferred<Response>();
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("education_level=LOWER_SECONDARY")) return pending.promise;
      if (url.startsWith("/api/lesson-templates?")) return new Response(JSON.stringify({ items, next_cursor: null, taxonomy }), { status: 200 });
      if (url === "/api/lesson-templates/saved") return new Response(JSON.stringify({ template_ids: [] }), { status: 200 });
      return new Response(JSON.stringify({ items: [], quota: { used: 0, limit: 10 } }), { status: 200 });
    });
    const queryClient = testQueryClient();
    queryClient.setQueryData(queryKeys.lessonTemplates(query), { items, next_cursor: null, taxonomy });
    render(<LessonTemplateLibraryPage initialQuery={query} />, queryClient);

    expect(screen.getByText("Phép cộng phân số")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "THCS" }));

    await waitFor(() => expect(screen.queryByText("Phép cộng phân số")).toBeNull());
    expect(screen.getByText("Đang tải thư viện…")).toBeTruthy();
    pending.resolve(new Response(JSON.stringify({ items: [], next_cursor: null, taxonomy }), { status: 200 }));
  });

  it("invalidates saved ids and every filtered library after a successful save", async () => {
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/save") && init?.method === "POST") return new Response(JSON.stringify({ saved: true }), { status: 200 });
      if (url === "/api/lesson-templates/saved") return new Response(JSON.stringify({ template_ids: [] }), { status: 200 });
      if (url.startsWith("/api/lesson-templates?")) return new Response(JSON.stringify({ items, next_cursor: null, taxonomy }), { status: 200 });
      return new Response(JSON.stringify({ items: [], quota: { used: 0, limit: 10 } }), { status: 200 });
    });
    const { queryClient } = render(<LessonTemplateLibraryPage initialItems={items} initialTaxonomy={taxonomy} initialQuery={{ tab: "POPULAR", sort: "POPULAR", limit: 24 }} />);
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    fireEvent.click(screen.getByRole("button", { name: "Lưu Phép cộng phân số" }));

    await waitFor(() => expect(invalidate).toHaveBeenCalledWith(expect.objectContaining({ queryKey: queryKeys.lessonTemplateSaved })));
    expect(invalidate).toHaveBeenCalledWith(expect.objectContaining({ queryKey: queryKeys.lessonTemplatesRoot }));
  });

  it("renders the approved library hierarchy, badges, stats, and responsive filters", () => {
    render(<LessonTemplateLibraryPage initialItems={items} initialTaxonomy={taxonomy} initialQuery={{ tab: "POPULAR", sort: "POPULAR", limit: 24 }} />);
    expect(screen.getByRole("heading", { name: "Thư viện chia sẻ" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Chia sẻ giáo án, lan tỏa điều hay" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Phổ biến" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByText("Huy hiệu đóng góp")).toBeTruthy();
    expect(screen.getByText("12 lượt dùng")).toBeTruthy();
    expect(screen.getByText("Dùng mẫu")).toBeTruthy();
    expect(screen.getByRole("complementary", { name: "Đóng góp giáo án" })).toBeTruthy();
  });

  it("shows the contributor's photo on the card and falls back to their initials", () => {
    const avatarUrl = "https://db.example.com/storage/v1/object/public/avatars/teachers/11111111-1111-4111-8111-111111111111/33333333-3333-4333-8333-333333333333.webp";
    const withPhoto = [{ ...items[0]!, contributor: { ...items[0]!.contributor!, avatarUrl } }];

    const withPhotoView = render(<LessonTemplateLibraryPage initialItems={withPhoto} initialTaxonomy={taxonomy} initialQuery={{ tab: "POPULAR", sort: "POPULAR", limit: 24 }} />);
    expect(withPhotoView.container.querySelector(`img[src="${avatarUrl}"]`)).toBeTruthy();
    withPhotoView.unmount();

    render(<LessonTemplateLibraryPage initialItems={items} initialTaxonomy={taxonomy} initialQuery={{ tab: "POPULAR", sort: "POPULAR", limit: 24 }} />);
    expect(screen.getByText("QH")).toBeTruthy();
  });

  it("updates filters and the URL without a full navigation", async () => {
    render(<LessonTemplateLibraryPage initialItems={items} initialTaxonomy={taxonomy} initialQuery={{ tab: "POPULAR", sort: "POPULAR", limit: 24 }} />);
    fireEvent.click(screen.getByRole("button", { name: "THCS" }));
    await waitFor(() => expect(window.location.search).toContain("education_level=LOWER_SECONDARY"));
    expect((screen.getByRole("combobox", { name: "Lớp" }) as HTMLSelectElement).value).toBe("");
    fireEvent.change(screen.getByRole("searchbox", { name: "Tìm trong thư viện" }), { target: { value: "phân số" } });
    await waitFor(() => expect(window.location.search).toContain("q=ph%C3%A2n+s%E1%BB%91"));
  });

  it("opens preview and keeps the clone action on the real use endpoint", async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockImplementation(async (input, init) => {
      if (String(input).includes("/api/lesson-templates/tpl-1") && !String(input).endsWith("/use")) {
        return new Response(JSON.stringify({ template: { ...items[0]!, revisionId: "rev-1", revisionNo: 1, structuredContent: { schemaVersion: "lesson-plan-v1", metadata: { title: items[0]!.title } } } }), { status: 200 });
      }
      if (String(input).endsWith("/use")) return new Response(JSON.stringify({ lesson_plan_id: "lesson-1" }), { status: 201 });
      return new Response(JSON.stringify({ items, next_cursor: null, taxonomy }), { status: 200 });
    });
    render(<LessonTemplateLibraryPage initialItems={items} initialTaxonomy={taxonomy} initialQuery={{ tab: "POPULAR", sort: "POPULAR", limit: 24 }} />);
    fireEvent.click(screen.getByRole("button", { name: "Xem trước Phép cộng phân số" }));
    expect(await screen.findByRole("dialog", { name: "Xem trước giáo án" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Dùng mẫu Phép cộng phân số" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/api/lesson-templates/tpl-1/use"), expect.objectContaining({ method: "POST" })));
  });

  it("opens a private report dialog and posts the selected reason", async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockImplementation(async (input) => {
      if (String(input).includes("/report")) return new Response(JSON.stringify({ id: "report-1" }), { status: 201 });
      return new Response(JSON.stringify({ items, next_cursor: null, taxonomy }), { status: 200 });
    });
    render(<LessonTemplateLibraryPage initialItems={items} initialTaxonomy={taxonomy} initialQuery={{ tab: "POPULAR", sort: "POPULAR", limit: 24 }} />);
    fireEvent.click(screen.getByRole("button", { name: "Báo cáo mẫu Phép cộng phân số" }));
    expect(screen.getByRole("dialog", { name: "Báo cáo mẫu giáo án" })).toBeTruthy();
    fireEvent.change(screen.getByRole("combobox", { name: "Lý do báo cáo" }), { target: { value: "privacy" } });
    fireEvent.click(screen.getByRole("button", { name: "Gửi báo cáo" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/api/lesson-templates/tpl-1/report"), expect.objectContaining({ method: "POST", body: JSON.stringify({ reason: "privacy", details: "" }) })));
  });
});

describe("browse tabs", () => {
  const base = items[0] as LessonTemplateListItem;
  const mixed: LessonTemplateListItem[] = [
    { ...base, id: "tpl-primary", title: "Phép cộng phân số", educationLevel: "PRIMARY", subjectName: "Toán" },
    { ...base, id: "tpl-secondary", title: "Định luật 1 Newton", educationLevel: "UPPER_SECONDARY", grade: 10, subjectName: "Vật lí" },
  ];

  it("groups results by cấp học instead of leaving the tab inert", async () => {
    render(<LessonTemplateLibraryPage initialItems={mixed} initialTaxonomy={taxonomy} initialQuery={{ tab: "BY_LEVEL", sort: "POPULAR", limit: 24 }} />);
    // Section headers only exist when the tab actually regroups the results.
    expect(screen.getByRole("region", { name: "Tiểu học" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "THPT" })).toBeTruthy();
  });

  it("groups results by môn học", () => {
    render(<LessonTemplateLibraryPage initialItems={mixed} initialTaxonomy={taxonomy} initialQuery={{ tab: "BY_SUBJECT", sort: "POPULAR", limit: 24 }} />);
    expect(screen.getByRole("region", { name: "Toán" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Vật lí" })).toBeTruthy();
  });

  it("keeps a flat grid on the Phổ biến tab", () => {
    render(<LessonTemplateLibraryPage initialItems={mixed} initialTaxonomy={taxonomy} initialQuery={{ tab: "POPULAR", sort: "POPULAR", limit: 24 }} />);
    expect(screen.queryByRole("region", { name: "Tiểu học" })).toBeNull();
  });
});

describe("card badges", () => {
  const base = items[0] as LessonTemplateListItem;

  it("labels an official template as 1giaovien and a community one as Cộng đồng", () => {
    render(<LessonTemplateLibraryPage initialItems={[
      { ...base, id: "tpl-official", sourceType: "OFFICIAL", title: "Mẫu chính thức" },
      { ...base, id: "tpl-community", sourceType: "COMMUNITY", title: "Mẫu cộng đồng" },
    ]} initialTaxonomy={taxonomy} initialQuery={{ tab: "POPULAR", sort: "POPULAR", limit: 24 }} />);
    expect(screen.getByText("1giaovien")).toBeTruthy();
    expect(screen.getByText("Cộng đồng")).toBeTruthy();
  });

  it("only flags Mới for templates published in the last 30 days", () => {
    const old = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
    render(<LessonTemplateLibraryPage initialItems={[{ ...base, id: "tpl-old", publishedAt: old }]} initialTaxonomy={taxonomy} initialQuery={{ tab: "POPULAR", sort: "POPULAR", limit: 24 }} />);
    expect(screen.queryByText("Mới")).toBeNull();
  });
});
