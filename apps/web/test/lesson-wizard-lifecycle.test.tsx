// @vitest-environment jsdom
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LessonWizard } from "../components/wizard/lesson-wizard.js";
import type { TextbookEditionOption, TextbookLessonOption } from "../components/wizard/types.js";

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => { resolve = resolvePromise; });
  return { promise, resolve };
}

function jsonResponse(body: unknown) {
  return { ok: true, json: async () => body } as Response;
}

const oldEdition: TextbookEditionOption = {
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  textbookId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  textbookTitle: "Toán cũ",
  editionLabel: "Bộ cũ",
};
const newEdition: TextbookEditionOption = {
  id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  textbookId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  textbookTitle: "Toán mới",
  editionLabel: "Bộ mới",
};
const oldLesson: TextbookLessonOption = {
  id: "11111111-1111-4111-8111-111111111111",
  edition_id: oldEdition.id,
  chapter_title: null,
  lesson_code: "Bài 1",
  lesson_title: "Bài 1. Hàm số cũ",
  page_start: 10,
  page_end: 14,
  sort_order: 1,
};
const newLesson: TextbookLessonOption = {
  id: "22222222-2222-4222-8222-222222222222",
  edition_id: newEdition.id,
  chapter_title: null,
  lesson_code: "Bài 2",
  lesson_title: "Bài 2. Hàm số mới",
  page_start: 20,
  page_end: 25,
  sort_order: 2,
};

function renderWizard() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <LessonWizard
        educationLevels={[{ code: "upper_secondary", name_vi: "THPT" }]}
        grades={[{ id: 12, education_level_code: "upper_secondary", name_vi: "Lớp 12" }]}
        subjects={[{ id: "old-subject", name_vi: "Toán" }, { id: "new-subject", name_vi: "Vật lí" }]}
        initial={{
          educationLevelCode: "upper_secondary",
          gradeId: "12",
          subjectId: "old-subject",
          title: "ham so",
        }}
      />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  router.push.mockReset();
  router.refresh.mockReset();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("LessonWizard SGK catalog lifecycle", () => {
  it("clears old selectable scope synchronously and ignores a late edition response", async () => {
    const oldEditionResponse = deferred<Response>();
    const newCatalogResponse = deferred<Response>();
    let oldEditionSignal: AbortSignal | undefined;
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/textbooks/grounding-options")) {
        const params = new URL(url, "http://localhost").searchParams;
        const subjectId = params.get("subjectId");
        const editionId = params.get("editionId");
        if (subjectId === "old-subject" && editionId === oldEdition.id) {
          oldEditionSignal = init?.signal ?? undefined;
          return oldEditionResponse.promise;
        }
        if (subjectId === "old-subject") return Promise.resolve(jsonResponse({ editions: [oldEdition], lessons: [oldLesson] }));
        if (subjectId === "new-subject" && editionId === newEdition.id) {
          return Promise.resolve(jsonResponse({ lessons: [newLesson] }));
        }
        if (subjectId === "new-subject") return newCatalogResponse.promise;
      }
      return Promise.resolve(jsonResponse({ items: [] }));
    }));

    renderWizard();
    const titleInput = screen.getByLabelText("Tên bài dạy");
    fireEvent.focus(titleInput);
    const oldOption = await screen.findByRole("option", { name: /Hàm số cũ.*Toán cũ/u });
    fireEvent.click(oldOption);
    await waitFor(() => expect(screen.getByText(/Toán cũ · Bài 1\. Hàm số cũ/u)).toBeTruthy());

    fireEvent.change(screen.getByLabelText("Môn học"), { target: { value: "new-subject" } });
    expect(screen.getByText("Chưa chọn SGK")).toBeTruthy();
    expect(oldEditionSignal?.aborted).toBe(true);
    fireEvent.focus(titleInput);
    expect(screen.queryByRole("listbox")).toBeNull();

    await act(async () => {
      oldEditionResponse.resolve(jsonResponse({ lessons: [oldLesson] }));
      await oldEditionResponse.promise;
    });
    expect(screen.queryByRole("listbox")).toBeNull();

    fireEvent.change(titleInput, { target: { value: "ham so moi" } });
    await act(async () => {
      newCatalogResponse.resolve(jsonResponse({ editions: [newEdition], lessons: [newLesson] }));
      await newCatalogResponse.promise;
    });
    const newList = await screen.findByRole("listbox");
    expect(within(newList).queryByText(/Hàm số cũ/u)).toBeNull();
    fireEvent.click(within(newList).getByRole("option", { name: /Hàm số mới.*Toán mới/u }));

    fireEvent.click(screen.getByRole("button", { name: /Tiếp tục – AI soạn thảo/u }));
    await waitFor(() => {
      expect((screen.getByLabelText("Bộ SGK / phiên bản") as HTMLSelectElement).value).toBe(newEdition.id);
      expect((screen.getByLabelText("Bài trong SGK") as HTMLSelectElement).value).toBe(newLesson.id);
    });
  });

  it("ignores a late grade/subject catalog response and renders only the new catalog", async () => {
    const oldCatalogResponse = deferred<Response>();
    const newCatalogResponse = deferred<Response>();
    let oldCatalogSignal: AbortSignal | undefined;
    let newCatalogSignal: AbortSignal | undefined;
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/textbooks/grounding-options")) {
        const params = new URL(url, "http://localhost").searchParams;
        if (params.get("subjectId") === "old-subject") {
          oldCatalogSignal = init?.signal ?? undefined;
          return oldCatalogResponse.promise;
        }
        if (params.get("subjectId") === "new-subject") {
          newCatalogSignal = init?.signal ?? undefined;
          return newCatalogResponse.promise;
        }
      }
      return Promise.resolve(jsonResponse({ items: [] }));
    }));

    const view = renderWizard();
    const titleInput = screen.getByLabelText("Tên bài dạy");
    fireEvent.change(screen.getByLabelText("Môn học"), { target: { value: "new-subject" } });
    fireEvent.change(titleInput, { target: { value: "ham so moi" } });
    expect(oldCatalogSignal?.aborted).toBe(true);
    expect(screen.getByText("Đang tải mục lục SGK...")).toBeTruthy();

    await act(async () => {
      oldCatalogResponse.resolve(jsonResponse({ editions: [oldEdition], lessons: [oldLesson] }));
      await oldCatalogResponse.promise;
    });
    expect(screen.queryByRole("listbox")).toBeNull();

    await act(async () => {
      newCatalogResponse.resolve(jsonResponse({ editions: [newEdition], lessons: [newLesson] }));
      await newCatalogResponse.promise;
    });
    const list = await screen.findByRole("listbox");
    expect(within(list).getByRole("option", { name: /Hàm số mới.*Toán mới/u })).toBeTruthy();
    expect(within(list).queryByText(/Hàm số cũ/u)).toBeNull();
    expect(screen.queryByText("Đang tải mục lục SGK...")).toBeNull();

    view.unmount();
    expect(newCatalogSignal?.aborted).toBe(true);
  });
});
