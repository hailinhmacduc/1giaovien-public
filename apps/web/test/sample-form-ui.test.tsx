// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { LessonPlanCustomV1 } from "@soanday/ai-contracts/src/lesson-form.js";
import { SampleFormPicker } from "../components/wizard/sample-form-picker.js";
import { CustomLessonEditor } from "../components/editor/custom-lesson-editor.js";
import { matchDetectedSubject, SampleFormLessonCreator } from "../components/lessons/sample-form-lesson-creator.js";

const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/link", () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: vi.fn(async () => undefined) }) }));

beforeEach(() => vi.stubGlobal("React", React));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const FORM_ID = "0f8fad5b-d9cb-469f-a165-70867728950e";
const READY_FORM = { id: FORM_ID, name: "Mẫu tổ Toán", status: "ready", errorCode: null, analysisMode: "ai", sourceFileName: "mau.docx", createdAt: "2026-09-13T00:00:00.000Z", updatedAt: "2026-09-13T00:00:00.000Z" };

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

describe("SampleFormPicker", () => {
  it("offers “Dùng giáo án này làm khung mẫu” only on ready forms and explains failed ones", async () => {
    const onSelect = vi.fn();
    vi.stubGlobal("fetch", vi.fn(async () => json({
      items: [READY_FORM, { ...READY_FORM, id: "1f8fad5b-d9cb-469f-a165-70867728950e", name: "Scan", status: "failed", errorCode: "scanned_pdf" }],
    })));
    render(<SampleFormPicker selectedId={null} onSelect={onSelect} />);
    const buttons = await screen.findAllByRole("button", { name: "Dùng giáo án này làm khung mẫu" });
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]!);
    expect(onSelect).toHaveBeenCalledWith({ id: FORM_ID, name: "Mẫu tổ Toán" });
    expect(screen.getByText(/ảnh scan/)).toBeTruthy();
    // Không truyền onEdit thì không có nút "Sửa giáo án".
    expect(screen.queryByRole("button", { name: "Sửa giáo án" })).toBeNull();
  });

  it("thêm nút “Sửa giáo án” mở đúng giáo án đã tải lên", async () => {
    const onEdit = vi.fn();
    const onSelect = vi.fn();
    vi.stubGlobal("fetch", vi.fn(async () => json({ items: [READY_FORM] })));
    render(<SampleFormPicker selectedId={null} onSelect={onSelect} onEdit={onEdit} />);
    fireEvent.click(await screen.findByRole("button", { name: "Sửa giáo án" }));
    expect(onEdit).toHaveBeenCalledWith({ id: FORM_ID, name: "Mẫu tổ Toán" });
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("explains a legacy .doc upload without calling the API", async () => {
    const fetchMock = vi.fn(async () => json({ items: [] }));
    vi.stubGlobal("fetch", fetchMock);
    const { container } = render(<SampleFormPicker selectedId={null} onSelect={vi.fn()} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    fireEvent.change(container.querySelector("input[type=file]") as HTMLInputElement, { target: { files: [new File(["x"], "giao-an.doc")] } });
    expect(await screen.findByText(/File .doc đời cũ chưa hỗ trợ/)).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("SampleFormLessonCreator", () => {
  const levels = [{ code: "lower_secondary" as const, name_vi: "THCS" }];
  const grades = [{ id: 7, education_level_code: "lower_secondary" as const, name_vi: "Lớp 7" }];
  const subjects = [{ id: "math", name_vi: "Toán" }, { id: "lit", name_vi: "Ngữ văn" }];

  it("matches subject names written in a sample", () => {
    expect(matchDetectedSubject(subjects, "toán")?.id).toBe("math");
    expect(matchDetectedSubject(subjects, "Ngữ văn 7")?.id).toBe("lit");
    expect(matchDetectedSubject(subjects, "Hoá học")).toBeNull();
  });

  it("opens the editor straight from a saved form, asking only for what the sample does not state", async () => {
    let calls = 0;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/lesson-forms") return json({ items: [READY_FORM] });
      if (url === `/api/lesson-forms/${FORM_ID}/lesson`) {
        calls += 1;
        if (calls === 1) return json({ error: "needs_info", missing: ["subject"], title: "Dãy tỉ số bằng nhau", gradeId: 7, detectedSubject: null, durationMinutes: 90 }, 422);
        // Hỏi thêm lớp/môn xong vẫn phải giữ đúng lựa chọn "Sửa giáo án" ban đầu.
        expect(JSON.parse(String(init!.body))).toEqual({ gradeId: 7, subjectId: "math", title: "Dãy tỉ số bằng nhau", content: "keep" });
        return json({ id: "lesson-9" }, 201);
      }
      return json({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<SampleFormLessonCreator educationLevels={levels} grades={grades} subjects={subjects} />);

    fireEvent.click(await screen.findByRole("button", { name: "Sửa giáo án" }));
    expect(await screen.findByText("Giáo án mẫu chưa ghi lớp hoặc môn")).toBeTruthy();
    expect((screen.getByLabelText("Tên bài dạy") as HTMLInputElement).value).toBe("Dãy tỉ số bằng nhau");
    fireEvent.change(screen.getByLabelText("Môn học"), { target: { value: "math" } });
    fireEvent.click(screen.getByRole("button", { name: "Vào soạn" }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/lessons/lesson-9"));
  });
});

describe("SampleFormLessonCreator — dùng mẫu làm khung", () => {
  const levels = [{ code: "lower_secondary" as const, name_vi: "THCS" }];
  const grades = [{ id: 7, education_level_code: "lower_secondary" as const, name_vi: "Lớp 7" }];
  const subjects = [{ id: "math", name_vi: "Toán" }];

  it("hỏi tên bài mới rồi mới tạo giáo án, không lấy lại tên bài của mẫu", async () => {
    const bodies: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/lesson-forms") return json({ items: [READY_FORM] });
      if (url === `/api/lesson-forms/${FORM_ID}/lesson`) {
        bodies.push(JSON.parse(String(init!.body)));
        return json({ id: "lesson-moi" }, 201);
      }
      return json({}, 404);
    }));
    render(<SampleFormLessonCreator educationLevels={levels} grades={grades} subjects={subjects} />);

    fireEvent.click(await screen.findByRole("button", { name: "Dùng giáo án này làm khung mẫu" }));
    expect(bodies).toHaveLength(0);
    const create = screen.getByRole("button", { name: "Tạo giáo án mới" }) as HTMLButtonElement;
    expect(create.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Tên bài dạy mới"), { target: { value: "Bài 22: Đại lượng tỉ lệ thuận" } });
    fireEvent.click(create);
    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/lessons/lesson-moi"));
    expect(bodies).toEqual([{ content: "blank", title: "Bài 22: Đại lượng tỉ lệ thuận" }]);
  });
});

const PLAN: LessonPlanCustomV1 = {
  schemaVersion: "lesson-plan-custom-v1",
  metadata: { title: "Tia số", grade: 3, subject: "Toán", durationMinutes: 35 },
  form: { id: FORM_ID, name: "Mẫu tổ Toán" },
  nodes: [
    { kind: "field", id: "t", label: "Tên bài dạy", hint: "", value: "Tia số", multiline: false, bind: "title" },
    { kind: "section", id: "s1", title: "I. MỤC TIÊU", children: [
      { kind: "field", id: "k", label: "Về kiến thức", hint: "Nhận biết tia số", value: "", multiline: true, bind: null },
    ] },
    { kind: "section", id: "s3", title: "III. TIẾN TRÌNH", children: [
      { kind: "repeat", id: "r", label: "", itemLabel: "Hoạt động",
        template: [{ kind: "field", id: "tpl", label: "Mục tiêu", hint: "", value: "", multiline: true, bind: null }],
        items: [{ id: "i1", title: "Hoạt động 1: Khởi động", children: [
          { kind: "field", id: "i1f", label: "Mục tiêu", hint: "", value: "", multiline: true, bind: null },
        ] }] },
    ] },
  ],
};

describe("CustomLessonEditor", () => {
  it("renders the form tree, autosaves edits and adds a repeat item", async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) as { expectedRevision: number } : null;
      return json({ revision: (body?.expectedRevision ?? 0) + 1 });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<CustomLessonEditor lessonPlanId="lesson-1" title="Tia số" status="ready" initialContent={PLAN} initialRevision={2} />);

    expect(screen.getByText("Theo form: Mẫu tổ Toán")).toBeTruthy();
    const knowledge = screen.getByLabelText("Về kiến thức") as HTMLTextAreaElement;
    expect(knowledge.placeholder).toBe("Gợi ý từ mẫu: Nhận biết tia số");
    fireEvent.change(knowledge, { target: { value: "HS nhận biết tia số" } });
    fireEvent.click(screen.getByRole("button", { name: /Thêm hoạt động/ }));
    expect(screen.getByDisplayValue("Hoạt động 2")).toBeTruthy();

    await waitFor(() => expect(fetchMock).toHaveBeenCalled(), { timeout: 2_000 });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/lesson-plans/lesson-1");
    const saved = JSON.parse(String(init!.body)) as { expectedRevision: number; content: LessonPlanCustomV1 };
    expect(saved.expectedRevision).toBe(2);
    const process = saved.content.nodes[2]!;
    expect(process.kind === "section" && process.children[0]!.kind === "repeat" && process.children[0]!.items.length).toBe(2);
  });

  it("asks AI for a suggestion on one field and lets the teacher use it", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/lesson-plans/lesson-1/form-assist") {
        const body = JSON.parse(String(init!.body)) as { action: string; nodeId: string; content: LessonPlanCustomV1 };
        expect(body).toMatchObject({ action: "suggest", nodeId: "k" });
        expect(body.content.schemaVersion).toBe("lesson-plan-custom-v1");
        return json({ jobId: "ai-authoring-1", statusUrl: "/api/ai-jobs/ai-authoring-1", remaining: 59 }, 202);
      }
      if (url === "/api/ai-jobs/ai-authoring-1") {
        return json({ status: "completed", result: { action: "suggest", suggestion: { kind: "field", nodeId: "k", text: "- HS nhận biết tia số.", note: "Bám mục tiêu" } } });
      }
      const body = init?.body ? JSON.parse(String(init.body)) as { expectedRevision: number } : null;
      return json({ revision: (body?.expectedRevision ?? 0) + 1 });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<CustomLessonEditor lessonPlanId="lesson-1" title="Tia số" status="ready" initialContent={PLAN} initialRevision={2} />);

    fireEvent.click(screen.getAllByRole("button", { name: "AI gợi ý" })[0]!);
    expect(await screen.findByText("- HS nhận biết tia số.", {}, { timeout: 4_000 })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Đồng ý, để AI sửa mục này" }));
    expect((screen.getByLabelText("Về kiến thức") as HTMLTextAreaElement).value).toBe("- HS nhận biết tia số.");
  });

  it("đổi tên giáo án ngay trên đầu trang: lưu tên trong kho và đổi ô tên bài", async () => {
    const calls: { url: string; body: unknown }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      calls.push({ url, body });
      if (url === "/api/lesson-plans/lesson-1/title") return json({ title: body.title });
      return json({ revision: ((body as { expectedRevision?: number } | null)?.expectedRevision ?? 0) + 1 });
    }));
    render(<CustomLessonEditor lessonPlanId="lesson-1" title="Tia số" status="ready" initialContent={PLAN} initialRevision={2} />);

    const input = screen.getByLabelText("Tên giáo án") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "Số tự nhiên" } });
    fireEvent.blur(input);
    expect(await screen.findByText("Đã đổi tên")).toBeTruthy();
    expect(calls.find((call) => call.url === "/api/lesson-plans/lesson-1/title")?.body).toEqual({ title: "Số tự nhiên" });
    await waitFor(() => expect(calls.some((call) => call.url === "/api/lesson-plans/lesson-1")).toBe(true), { timeout: 2_000 });
    const saved = calls.filter((call) => call.url === "/api/lesson-plans/lesson-1").at(-1)!.body as { content: LessonPlanCustomV1 };
    expect(saved.content.metadata.title).toBe("Số tự nhiên");
    expect(saved.content.nodes[0]).toMatchObject({ bind: "title", value: "Số tự nhiên" });
  });
});
