// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { PlanEditor } from "../components/preschool/plan-editor.js";
import { PreschoolIllustration } from "../components/preschool/illustration.js";
import { templatePlan } from "../lib/preschool/plans.js";
import { Sparkles } from "../components/ui/icons.js";

const userId = "0d154c8b-07aa-462b-a899-bffc4119c96d";
const ref = {
  kind: "pexels" as const,
  path: `${userId}/pexels-7.jpg`,
  alt: "Rabbit in grass",
  photographer: "Lan",
  photographerUrl: "https://www.pexels.com/@lan",
  pexelsUrl: "https://www.pexels.com/photo/7/",
};

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://supabase.example");
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function picker() {
  const dialogs = [...document.querySelectorAll("dialog[open]")];
  return dialogs[dialogs.length - 1] as HTMLElement;
}

describe("stored plan photos", () => {
  it("renders a stored Pexels photo from the public bucket with attribution", () => {
    const { container } = render(<PreschoolIllustration name={ref} fallback={Sparkles} size="step" />);
    const img = container.querySelector("img")!;
    expect(img.getAttribute("src")).toBe(`https://supabase.example/storage/v1/object/public/preschool-photos/${userId}/pexels-7.jpg`);
    expect(img.getAttribute("alt")).toBe("Rabbit in grass");
    expect(screen.getByText("Ảnh: Lan / Pexels")).toBeTruthy();
  });
});

describe("Đổi tranh picker", () => {
  it("swaps the cover for a library illustration found without accents and removes a step picture", () => {
    render(<PlanEditor initial={templatePlan("rabbit", "4-5")} onClose={() => {}} onSaved={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Đổi tranh bìa" }));
    const dialog = picker();
    expect(within(dialog).getByRole("heading", { name: "Chọn tranh bìa" })).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText("Tìm tranh"), { target: { value: "con meo" } });
    expect(within(dialog).queryByRole("button", { name: "Con thỏ" })).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Con mèo" }));
    expect(screen.queryByRole("heading", { name: "Chọn tranh bìa" })).toBeNull();
    expect(screen.getByTestId("visual-cover").querySelector("img")?.getAttribute("src")).toBe("/preschool/illustrations/cat.webp");

    fireEvent.click(screen.getByRole("button", { name: "Đổi tranh bước 1" }));
    fireEvent.click(within(picker()).getByRole("button", { name: "Bỏ tranh" }));
    expect(screen.getByTestId("visual-step-1").querySelector(".ps-illus-fallback")).not.toBeNull();
  });

  it("searches real photos, stores the chosen one and saves it into the plan", async () => {
    const calls: Array<{ url: string; body?: string }> = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body ? String(init.body) : undefined });
      if (url.startsWith("/api/preschool/photos/search")) {
        return Response.json({ photos: [{ id: 7, alt: "Rabbit", photographer: "Lan", thumbUrl: "https://images.pexels.com/photos/7/tiny.jpeg" }], remaining: 59 });
      }
      if (url === "/api/preschool/photos") return Response.json({ photo: ref });
      return Response.json({ plan: { id: "saved" } });
    }));
    const saved = vi.fn();
    render(<PlanEditor initial={templatePlan("rabbit", "4-5")} onClose={() => {}} onSaved={saved} />);
    fireEvent.click(screen.getByRole("button", { name: "Đổi tranh bước 2" }));
    fireEvent.click(within(picker()).getByRole("tab", { name: "Ảnh thật" }));
    const query = within(picker()).getByLabelText("Từ khóa ảnh") as HTMLInputElement;
    expect(query.value).toBe("Trải nghiệm & khám phá");
    fireEvent.change(query, { target: { value: "rabbit" } });
    fireEvent.click(within(picker()).getByRole("button", { name: "Tìm ảnh" }));
    fireEvent.click(await within(picker()).findByRole("button", { name: "Chọn ảnh của Lan" }));
    await waitFor(() => expect(screen.queryByRole("tab", { name: "Ảnh thật" })).toBeNull());
    expect(calls[0]!.url).toBe("/api/preschool/photos/search?q=rabbit");
    expect(JSON.parse(calls[1]!.body!)).toEqual({ photoId: 7 });
    expect(within(screen.getByTestId("visual-step-2")).getByText("Ảnh: Lan / Pexels")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Lưu kế hoạch" }));
    await waitFor(() => expect(saved).toHaveBeenCalledOnce());
    expect(JSON.parse(calls[2]!.body!).plan.content.steps[1].illustration).toEqual(ref);
  });

  it("explains the daily limit and a disabled feature kindly", async () => {
    let status = 429;
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "x" }, { status })));
    render(<PlanEditor initial={templatePlan("rabbit", "4-5")} onClose={() => {}} onSaved={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Đổi tranh bìa" }));
    fireEvent.click(within(picker()).getByRole("tab", { name: "Ảnh thật" }));
    fireEvent.click(within(picker()).getByRole("button", { name: "Tìm ảnh" }));
    expect(await within(picker()).findByText(/hết 60 lượt tìm ảnh hôm nay/u)).toBeTruthy();
    status = 503;
    fireEvent.click(within(picker()).getByRole("button", { name: "Tìm ảnh" }));
    expect(await within(picker()).findByText(/chưa được bật/u)).toBeTruthy();
  });
});
