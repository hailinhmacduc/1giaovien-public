// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { PlanEditor } from "../components/preschool/plan-editor.js";
import { templatePlan, type PreschoolPlan } from "../lib/preschool/plans.js";

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
describe("preschool editor data safety", () => {
  it("opens a saved plan as one readable document before showing edit fields", () => {
    const existing: PreschoolPlan = {
      ...templatePlan("rabbit", "4-5"),
      id: "11e10251-71cb-4b16-a505-1eb23e9ec021",
      revision: 7,
      updatedAt: "2026-09-13T00:00:00Z",
      archived: false,
      generationStatus: "ready",
      generationSource: "ai",
      generationError: null,
    };
    render(
      <PlanEditor initial={existing} existing={existing} onClose={() => {}} onSaved={() => {}} />,
    );

    expect(screen.getByRole("article", { name: "Giáo án Thỏ con tìm bạn" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Kiến thức" })).toBeTruthy();
    expect(screen.queryByLabelText("Tên kế hoạch")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Chỉnh sửa" }));
    expect(screen.getByLabelText("Tên kế hoạch")).toBeTruthy();
  });
  it("does not allow manual editing while AI is still writing the plan", () => {
    const initial = templatePlan("rabbit", "4-5");
    const existing: PreschoolPlan = {
      ...initial,
      id: "11e10251-71cb-4b16-a505-1eb23e9ec021",
      revision: 1,
      updatedAt: "2026-09-14T00:00:00.000Z",
      archived: false,
      generationStatus: "generating",
      generationSource: "ai",
      generationError: null,
    };
    render(
      <PlanEditor initial={existing} existing={existing} onClose={() => {}} onSaved={() => {}} />,
    );

    expect(screen.getByText("AI đang hoàn thiện giáo án này")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Chỉnh sửa" })).toBeNull();
  });
  it("keeps oversized Vietnamese drafts editable and does not send them", async () => {
    const initial = templatePlan("rabbit", "4-5");
    initial.content.steps = Array.from({ length: 10 }, (_, index) => ({
      title: `Bước ${index + 1}`,
      minutes: 2,
      teacher: Array.from({ length: 4 }, () => "ế".repeat(200)),
      children: Array.from({ length: 4 }, () => "ế".repeat(200)),
      observationCue: "ế".repeat(200),
      illustration: null,
    }));
    initial.content.details = {
      childContext: "ế".repeat(1500), organization: "ế".repeat(1500), safetyAndInclusion: "ế".repeat(1500),
      familyConnection: "ế".repeat(1500), evaluationAndAdjustment: "ế".repeat(1500),
    };
    const fetcher = vi.fn(async () => new Response("{}", { status: 400 }));
    vi.stubGlobal("fetch", fetcher);
    render(
      <PlanEditor initial={initial} onClose={() => {}} onSaved={() => {}} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Lưu kế hoạch" }));
    await screen.findByRole("alert");
    expect(fetcher).not.toHaveBeenCalled();
    expect(
      screen.getByLabelText("Tên kế hoạch").closest("fieldset")?.disabled,
    ).toBe(false);
  });
  it("unlocks the retained draft after a definitive 400 rejection", async () => {
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 400 }));
    render(
      <PlanEditor
        initial={templatePlan("rabbit", "4-5")}
        onClose={() => {}}
        onSaved={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Lưu kế hoạch" }));
    await screen.findByRole("alert");
    expect(
      screen.getByLabelText("Tên kế hoạch").closest("fieldset")?.disabled,
    ).toBe(false);
  });
  it("retries a failed creation with the same ID and exact content", async () => {
    const writes: string[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      writes.push(String(init.body));
      return writes.length === 1
        ? new Response("{}", { status: 503 })
        : Response.json({ plan: { id: "saved" } });
    });
    const saved = vi.fn();
    render(
      <PlanEditor
        initial={templatePlan("rabbit", "4-5")}
        onClose={() => {}}
        onSaved={saved}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Lưu kế hoạch" }));
    await screen.findByRole("alert");
    expect(saved).not.toHaveBeenCalled();
    expect(
      (screen.getByLabelText("Tên kế hoạch") as HTMLInputElement).value,
    ).toBe("Thỏ con tìm bạn");
    fireEvent.click(screen.getByRole("button", { name: "Lưu kế hoạch" }));
    await waitFor(() => expect(saved).toHaveBeenCalledOnce());
    expect(writes).toHaveLength(2);
    expect(writes[1]).toBe(writes[0]);
    expect(JSON.parse(writes[0]!).id).toMatch(/^[0-9a-f-]{36}$/);
  });
  it("preserves draft on revision conflict and excludes server-only fields from writes", async () => {
    let payload: any;
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      payload = JSON.parse(String(init.body));
      return new Response("{}", { status: 409 });
    });
    const existing: PreschoolPlan = {
      ...templatePlan("rabbit", "4-5"),
      id: "11e10251-71cb-4b16-a505-1eb23e9ec021",
      revision: 7,
      updatedAt: "2026-09-13T00:00:00Z",
      archived: false,
    };
    const saved = vi.fn();
    const { container } = render(
      <PlanEditor
        initial={existing}
        existing={existing}
        onClose={() => {}}
        onSaved={saved}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Chỉnh sửa" }));
    fireEvent.change(screen.getByLabelText("Tên kế hoạch"), {
      target: { value: "Bản đang soạn của cô" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Lưu kế hoạch" }));
    await screen.findByRole("alert");
    expect(saved).not.toHaveBeenCalled();
    expect(payload.revision).toBe(7);
    expect(payload.plan.id).toBeUndefined();
    expect(payload.plan.revision).toBeUndefined();
    expect(
      (screen.getByLabelText("Tên kế hoạch") as HTMLInputElement).value,
    ).toBe("Bản đang soạn của cô");
    // Portal is outside the app shell that print media hides.
    expect(container.querySelector("dialog")).toBeNull();
    expect(document.body.querySelector(":scope > dialog[open]")).not.toBeNull();
  });
});
