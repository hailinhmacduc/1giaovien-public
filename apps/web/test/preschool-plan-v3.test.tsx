// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { PlanEditor } from "../components/preschool/plan-editor.js";
import { PreschoolPlanDocumentV3 } from "../components/preschool/plan-document-v3.js";
import { PreschoolIllustration } from "../components/preschool/illustration.js";
import { TOPIC_SUGGESTIONS } from "../lib/preschool/topics.js";
import { Sparkles } from "../components/ui/icons.js";
import { emptyPlan, isVisualPlan, normalizePlanV3, planInputSchema, splitLines, templatePlan } from "../lib/preschool/plans.js";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("preschool visual plan model", () => {
  it("creates new manual plans as valid v3 documents", () => {
    for (const kind of ["activity", "week", "day", "theme"] as const) {
      const plan = { ...emptyPlan("4-5", kind), title: "Kế hoạch mới" };
      expect(plan.content.schemaVersion).toBe("preschool-plan-v3");
      expect(planInputSchema.safeParse(normalizePlanV3(plan)).success).toBe(true);
    }
    expect(emptyPlan("4-5", "week").content.steps.map((step) => step.title)).toEqual(["Thứ hai", "Thứ ba", "Thứ tư", "Thứ năm", "Thứ sáu"]);
  });

  it("ships the activity templates as concise v3 with matching minutes", () => {
    for (const age of ["nursery", "4-5"] as const) {
      const plan = templatePlan("rabbit", age);
      expect(isVisualPlan(plan)).toBe(true);
      expect(planInputSchema.parse(plan).title).toBe("Thỏ con tìm bạn");
      expect(plan.content.steps.reduce((sum, step) => sum + step.minutes, 0)).toBe(plan.content.durationMinutes);
    }
  });

  it("drops blank lines only when normalising for save", () => {
    expect(splitLines("Một\n\nHai\n")).toEqual(["Một", "", "Hai", ""]);
    const plan = emptyPlan("4-5");
    plan.title = "A";
    plan.content.objectives.knowledge = [" Gọi tên ", "", "  "];
    plan.content.materials.teacher = [{ name: " ", illustration: null }, { name: "Bóng", illustration: "ball-play" }];
    const normalized = normalizePlanV3(plan);
    expect(normalized.content.objectives.knowledge).toEqual(["Gọi tên"]);
    expect(normalized.content.materials.teacher).toEqual([{ name: "Bóng", illustration: "ball-play" }]);
  });
});

describe("preschool illustration", () => {
  it("shows the illustration and falls back to the icon when missing or broken", () => {
    const { container, rerender } = render(<PreschoolIllustration name="apple" fallback={Sparkles} size="step" />);
    const img = container.querySelector("img")!;
    expect(img.getAttribute("src")).toBe("/preschool/illustrations/apple.webp");
    fireEvent.error(img);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector(".ps-illus-fallback")).not.toBeNull();
    rerender(<PreschoolIllustration name={null} fallback={Sparkles} size="cover" />);
    expect(container.querySelector(".ps-illus-fallback")).not.toBeNull();
  });

  it("offers age-appropriate topic suggestions for every age", () => {
    for (const age of ["nursery", "3-4", "4-5", "5-6"] as const) {
      expect(TOPIC_SUGGESTIONS[age].length).toBeGreaterThanOrEqual(6);
    }
    expect(TOPIC_SUGGESTIONS["4-5"]).toContain("Động vật");
  });
});

describe("visual plan document", () => {
  it("shows objectives as cards, a minute timeline and folds long details", () => {
    const plan = templatePlan("rabbit", "4-5");
    plan.content.details.familyConnection = "";
    render(<PreschoolPlanDocumentV3 plan={plan} />);
    const article = screen.getByRole("article", { name: "Giáo án Thỏ con tìm bạn" });
    expect(within(article).getByRole("heading", { name: "Kiến thức" })).toBeTruthy();
    expect(within(article).getByRole("heading", { name: "Kỹ năng" })).toBeTruthy();
    expect(within(article).getByRole("heading", { name: "Thái độ" })).toBeTruthy();
    const timeline = within(article).getByRole("list", { name: "Tiến trình tổ chức" });
    expect(timeline.querySelectorAll(":scope > li")).toHaveLength(3);
    expect(within(timeline).getAllByText("5 phút")).toHaveLength(2);
    const toggle = within(article).getByRole("button", { name: "Xem thêm chi tiết" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(article.querySelector(".ps-v3-more-body")?.classList.contains("is-collapsed")).toBe(true);
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(article.querySelector(".ps-v3-more-body")?.classList.contains("is-collapsed")).toBe(false);
    expect(within(article).getByRole("heading", { name: "An toàn và hỗ trợ cá nhân" })).toBeTruthy();
    expect(within(article).queryByRole("heading", { name: "Phối hợp với gia đình" })).toBeNull();
  });
});

describe("visual plan editor", () => {
  beforeEach(() => {
    HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
    HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  });

  it("opens a saved v3 plan as the visual document, labels AI output and edits lists line by line", async () => {
    const plan = templatePlan("rabbit", "4-5");
    const existing = { ...plan, id: "11e10251-71cb-4b16-a505-1eb23e9ec021", revision: 3, updatedAt: "2026-09-14T00:00:00Z", archived: false, generationStatus: "ready" as const, generationSource: "fake" as const, generationError: null };
    let payload: any;
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      payload = JSON.parse(String(init.body));
      return Response.json({ plan: { ...existing, ...payload.plan, revision: 4 } });
    }));
    const saved = vi.fn();
    render(<PlanEditor initial={existing} existing={existing} onClose={() => {}} onSaved={saved} />);
    expect(screen.getByRole("list", { name: "Tiến trình tổ chức" })).toBeTruthy();
    expect(screen.getByText("Dữ liệu thử nghiệm (AI giả lập)")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Chỉnh sửa" }));
    fireEvent.change(screen.getByLabelText("Kiến thức"), { target: { value: "Gọi tên thỏ\n\nBiết thỏ nhảy\n" } });
    fireEvent.change(screen.getByLabelText("Số phút bước 2"), { target: { value: "12" } });
    fireEvent.click(screen.getByRole("button", { name: "Lưu kế hoạch" }));
    await waitFor(() => expect(saved).toHaveBeenCalledOnce());
    expect(payload.plan.content.schemaVersion).toBe("preschool-plan-v3");
    expect(payload.plan.content.objectives.knowledge).toEqual(["Gọi tên thỏ", "Biết thỏ nhảy"]);
    expect(payload.plan.content.steps[1].minutes).toBe(12);
    expect(payload.plan.content.steps[1].illustration).toBe("jumping");
  });

  it("scrolls the dialog back to the top before printing so the header is not cut off", () => {
    render(<PlanEditor initial={templatePlan("rabbit", "4-5")} onClose={() => {}} onSaved={() => {}} />);
    const dialog = document.querySelector("dialog[open]") as HTMLDialogElement;
    dialog.scrollTop = 640;
    window.dispatchEvent(new Event("beforeprint"));
    expect(dialog.scrollTop).toBe(0);
  });

  it("adds and removes steps in the v3 form", () => {
    render(<PlanEditor initial={templatePlan("rabbit", "4-5")} onClose={() => {}} onSaved={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Thêm bước" }));
    expect(screen.getByLabelText("Tên bước 4")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Xóa bước 4" }));
    expect(screen.queryByLabelText("Tên bước 4")).toBeNull();
  });

  it("keeps legacy v2 plans on the original document and form", () => {
    const legacy = {
      title: "Giáo án cũ", ageGroup: "4-5" as const, kind: "activity" as const, scheduledDate: null, scheduledTime: null,
      content: {
        schemaVersion: "preschool-plan-v2" as const, theme: "Cây", domain: "cognitive" as const, durationMinutes: 25,
        objectives: "Quan sát lá.", preparation: "Lá.", observations: "", expectedOutcomes: "", childContext: "", organization: "",
        safetyAndInclusion: "", familyConnection: "", evaluationAndAdjustment: "",
        steps: [{ title: "Khám phá", description: "Quan sát", teacherSupport: "", childExperience: "", observationCue: "" }],
      },
    };
    const existing = { ...legacy, id: "21e10251-71cb-4b16-a505-1eb23e9ec021", revision: 1, updatedAt: "2026-09-14T00:00:00Z", archived: false };
    render(<PlanEditor initial={existing} existing={existing} onClose={() => {}} onSaved={() => {}} />);
    expect(screen.getByText("Mục tiêu giáo dục")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Chỉnh sửa" }));
    expect(screen.getByLabelText("Mục tiêu")).toBeTruthy();
  });
});
