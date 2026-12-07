// @vitest-environment jsdom
//
// Focused RTL coverage for schema-aware editor rendering. The legacy v1
// canvas/outline are stubbed so these tests exercise the real v2 surface,
// toolbar toggle, sidebar CTA and autosave boundary without depending on the
// unrelated v1 field widgets.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { LessonPlanV1, LessonPlanV2 } from "@soanday/ai-contracts";
import { LessonEditor } from "../components/editor/lesson-editor.js";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

beforeEach(() => {
  vi.useFakeTimers();
});

vi.mock("../components/editor/outline.js", () => ({
  Outline: () => React.createElement("div", null, "OUTLINE_STUB"),
}));
vi.mock("../components/editor/canvas.js", () => ({
  Canvas: () => React.createElement("div", null, "CANVAS_STUB"),
}));
vi.mock("../components/editor/inspector.js", () => ({
  Inspector: ({ onRewriteActiveChange }: { onRewriteActiveChange: (active: boolean) => void }) => React.createElement(
    "button",
    { type: "button", onClick: () => onRewriteActiveChange(true) },
    "INSPECTOR_REWRITE_ACTIVE",
  ),
}));
vi.mock("../components/editor/ai-assistant-panel.js", () => ({
  AiAssistantPanel: () => React.createElement("div", null, "AI_ASSISTANT_STUB"),
}));
vi.mock("../components/editor/editor-tabs.js", () => ({
  EditorTabs: () => React.createElement("div", null, "EDITOR_TABS_STUB"),
  DEFAULT_TAB_ID: "activities",
}));

function makeV1Plan(): LessonPlanV1 {
  return {
    schemaVersion: "lesson-plan-v1",
    metadata: { title: "Bài 1", grade: 5, subject: "Toán", durationMinutes: 35 },
    objectives: [{ id: "o1", category: "knowledge_skill", text: "Hiểu khái niệm", sourceRefs: [] }],
    preparation: { teacher: ["Giáo án"], students: ["SGK"] },
    activities: [
      {
        id: "a1",
        title: "Khởi động",
        durationMinutes: 5,
        objectiveIds: ["o1"],
        teacherActions: ["Giới thiệu bài"],
        studentActions: ["Lắng nghe"],
        expectedProducts: ["Câu trả lời"],
        assessment: { method: ["Quan sát"], evidence: ["Vở ghi"] },
        resources: [],
        sourceRefs: [],
        locked: false,
      },
    ],
    assessment: { duringLesson: [], afterLesson: [] },
    citations: [],
    assumptions: [],
  };
}

function makeV2Plan(): LessonPlanV2 {
  return {
    schemaVersion: "lesson-plan-v2",
    metadata: { title: "Phép cộng trong phạm vi 100", grade: 3, subject: "Toán", durationMinutes: 40 },
    objectives: {
      knowledge: ["Nhận biết phép cộng có nhớ trong phạm vi 100."],
      competencies: {
        general: [{ name: "Tự chủ và tự học", text: "Tự giác hoàn thành nhiệm vụ học tập." }],
        specific: [{ name: "Tư duy và lập luận toán học", text: "Giải thích được cách đặt tính." }],
      },
      qualities: [{ name: "Chăm chỉ", text: "Tích cực tham gia hoạt động học tập." }],
    },
    materials: {
      teacher: ["Bảng phụ", "Que tính"],
      students: ["Sách giáo khoa", "Vở bài tập"],
    },
    activities: [
      {
        id: "hd1",
        title: "Hoạt động 1: Khởi động",
        phase: "khoi_dong",
        durationMinutes: 5,
        objective: ["Tạo hứng thú học tập."],
        content: ["Trò chơi khởi động."],
        product: ["Câu trả lời của học sinh."],
        organization: {
          transfer: ["Giáo viên nêu luật chơi."],
          perform: ["Học sinh tham gia trò chơi."],
          report: ["Học sinh trình bày kết quả."],
          conclude: ["Giáo viên nhận xét, dẫn dắt vào bài."],
        },
        sourceRefs: [],
      },
    ],
    citations: [],
    assumptions: [],
  };
}

function renderEditor(content: LessonPlanV1 | LessonPlanV2) {
  return render(
    <LessonEditor
      lessonPlanId="lesson-1"
      title="Bài 1"
      gradeId={3}
      subjectId="toan"
      educationLevelCode="primary"
      durationMinutes={content.metadata.durationMinutes}
      currentVersionId={null}
      subjectLabel="Toán"
      gradeLabel="Lớp 3"
      initialContent={content}
      initialRevision={1}
      initialRewriteRunId={null}
      qualityCheck={null}
      qualityIssues={[]}
    />,
  );
}

describe("LessonEditor v2 handling", () => {
  it("mở 'Tạo slide' cho giáo án v2 đã có phiên bản lưu (AI Slide Canvas đọc mọi mẫu giáo án)", () => {
    render(
      <LessonEditor
        lessonPlanId="lesson-1"
        title="Bài 1"
        gradeId={3}
        subjectId="toan"
        educationLevelCode="primary"
        durationMinutes={40}
        currentVersionId="version-1"
        subjectLabel="Toán"
        gradeLabel="Lớp 3"
        initialContent={makeV2Plan()}
        initialRevision={1}
        initialRewriteRunId={null}
        qualityCheck={null}
        qualityIssues={[]}
      />,
    );

    const slidesLink = screen.getByRole("link", { name: /Tạo slide/ }) as HTMLAnchorElement;
    expect(slidesLink.getAttribute("aria-disabled")).toBe("false");
    expect(slidesLink.getAttribute("title")).toBeNull();
    expect(slidesLink.getAttribute("href")).toBe("/toolkit/slides?versionId=version-1");
  });

  it("keeps 'Tạo slide' working for a v1 lesson with a saved version", () => {
    render(
      <LessonEditor
        lessonPlanId="lesson-1"
        title="Bài 1"
        gradeId={3}
        subjectId="toan"
        educationLevelCode="primary"
        durationMinutes={35}
        currentVersionId="version-1"
        subjectLabel="Toán"
        gradeLabel="Lớp 3"
        initialContent={makeV1Plan()}
        initialRevision={1}
        initialRewriteRunId={null}
        qualityCheck={null}
        qualityIssues={[]}
      />,
    );

    const slidesLink = screen.getByRole("link", { name: /Tạo slide/ }) as HTMLAnchorElement;
    expect(slidesLink.getAttribute("aria-disabled")).toBe("false");
    expect(slidesLink.getAttribute("href")).toBe("/toolkit/slides?versionId=version-1");
  });

  it("opens v2 editing from the top toggle", () => {
    renderEditor(makeV2Plan());

    fireEvent.click(screen.getByRole("button", { name: "Chỉnh sửa" }));

    expect((screen.getByRole("textbox", { name: "Kiến thức 1" }) as HTMLTextAreaElement).value).toBe(
      "Nhận biết phép cộng có nhớ trong phạm vi 100.",
    );
  });

  it("opens the same v2 editor from Chỉnh sửa nội dung", () => {
    renderEditor(makeV2Plan());

    const editContent = screen.getByRole("button", { name: /Chỉnh sửa nội dung/ }) as HTMLButtonElement;
    expect(editContent.disabled).toBe(false);
    expect(editContent.getAttribute("aria-disabled")).toBe("false");
    fireEvent.click(editContent);

    expect(screen.getByRole("heading", { name: "I. MỤC TIÊU" })).toBeTruthy();
  });

  it("saves v2 field edits through the canonical optimistic PATCH", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ revision: 5 }),
    });
    vi.stubGlobal("fetch", fetchMock);
    renderEditor(makeV2Plan());

    fireEvent.click(screen.getByRole("button", { name: "Chỉnh sửa" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Kiến thức 1" }), {
      target: { value: "Cộng có nhớ trong phạm vi 100." },
    });

    await vi.advanceTimersByTimeAsync(800);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/lesson-plans/lesson-1");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body as string)).toMatchObject({
      expectedRevision: 1,
      content: { objectives: { knowledge: ["Cộng có nhớ trong phạm vi 100."] } },
    });
  });

  it("keeps the edit toggle enabled for v1 lessons and switches into the v1 edit UI", () => {
    renderEditor(makeV1Plan());

    const editToggle = screen.getByRole("button", { name: "Chỉnh sửa" }) as HTMLButtonElement;
    expect(editToggle.disabled).toBe(false);
    expect(editToggle.title).toBe("");

    fireEvent.click(editToggle);

    expect(screen.getByText("OUTLINE_STUB")).toBeTruthy();
    expect(screen.getByText("CANVAS_STUB")).toBeTruthy();
  });

  it("forces read mode and blocks re-entering manual edit while a rewrite is active", () => {
    renderEditor(makeV2Plan());
    fireEvent.click(screen.getByRole("button", { name: "Chỉnh sửa" }));
    expect(screen.getByRole("textbox", { name: "Kiến thức 1" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "INSPECTOR_REWRITE_ACTIVE" }));

    expect(screen.getByText("AI đang soạn lại, vui lòng chờ hoàn tất trước khi chỉnh sửa.")).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "Kiến thức 1" })).toBeNull();
    const editToggle = screen.getByRole("button", { name: "Chỉnh sửa" }) as HTMLButtonElement;
    const editContent = screen.getByRole("button", { name: /Chỉnh sửa nội dung/ }) as HTMLButtonElement;
    for (const control of [editToggle, editContent]) {
      expect(control.disabled).toBe(true);
      expect(control.getAttribute("aria-disabled")).toBe("true");
      expect(control.title).toBe("AI đang soạn lại, vui lòng chờ hoàn tất trước khi chỉnh sửa.");
    }
    fireEvent.click(editToggle);
    expect(screen.queryByRole("textbox", { name: "Kiến thức 1" })).toBeNull();
  });
});
