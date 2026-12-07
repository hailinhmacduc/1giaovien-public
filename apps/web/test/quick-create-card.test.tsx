// @vitest-environment jsdom
import { fireEvent, render, screen, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import React from "react";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const { QuickCreateCard } = await import("../components/quick-create-card.js");

const educationLevels = [
  { code: "lower_secondary" as const, name_vi: "THCS" },
  { code: "upper_secondary" as const, name_vi: "THPT" },
];
const grades = [
  { id: 6, education_level_code: "lower_secondary" as const, name_vi: "Lớp 6" },
  { id: 10, education_level_code: "upper_secondary" as const, name_vi: "Lớp 10" },
];
const subjects = [{ id: "sub-van", name_vi: "Ngữ văn" }];

function setup() {
  render(<QuickCreateCard educationLevels={educationLevels} grades={grades} subjects={subjects} />);
}

afterEach(() => {
  cleanup();
  push.mockReset();
});

describe("QuickCreateCard", () => {
  it("tells the teacher which fields are missing instead of leaving a dead button", () => {
    setup();
    const create = screen.getByRole("button", { name: /Tạo ngay/ });
    expect(create.hasAttribute("disabled")).toBe(false);

    fireEvent.click(create);

    expect(push).not.toHaveBeenCalled();
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("Môn học");
    expect(alert.textContent).toContain("Lớp");
    expect(alert.textContent).toContain("Tên bài dạy");
  });

  it("routes to the wizard once the required fields are filled", () => {
    setup();
    fireEvent.change(screen.getByLabelText(/Môn học/), { target: { value: "sub-van" } });
    fireEvent.change(screen.getByLabelText(/^Lớp/), { target: { value: "6" } });
    fireEvent.change(screen.getByLabelText(/Tên bài dạy/), { target: { value: "  Bài 1. Truyện đồng thoại  " } });

    fireEvent.click(screen.getByRole("button", { name: /Tạo ngay/ }));

    expect(push).toHaveBeenCalledTimes(1);
    const url = new URL(push.mock.calls[0]![0] as string, "https://x.test");
    expect(url.pathname).toBe("/lessons/new");
    expect(url.searchParams.get("title")).toBe("Bài 1. Truyện đồng thoại");
    expect(url.searchParams.get("gradeId")).toBe("6");
    expect(url.searchParams.get("subjectId")).toBe("sub-van");
    expect(url.searchParams.get("durationMinutes")).toBe("45");
  });

  it("opens the full wizard from 'Nâng cao' even when the quick fields are empty", () => {
    setup();
    const advanced = screen.getByRole("button", { name: /Nâng cao/ });
    expect(advanced.hasAttribute("disabled")).toBe(false);

    fireEvent.click(advanced);

    expect(push).toHaveBeenCalledTimes(1);
    const url = new URL(push.mock.calls[0]![0] as string, "https://x.test");
    expect(url.pathname).toBe("/lessons/new");
    expect(url.searchParams.has("title")).toBe(false);
    expect(url.searchParams.has("gradeId")).toBe(false);
    expect(url.searchParams.has("subjectId")).toBe(false);
  });

  it("carries whatever is already filled into 'Nâng cao'", () => {
    setup();
    fireEvent.change(screen.getByLabelText(/Cấp học/), { target: { value: "lower_secondary" } });
    fireEvent.change(screen.getByLabelText(/Tên bài dạy/), { target: { value: "Chủ đề nháp" } });

    fireEvent.click(screen.getByRole("button", { name: /Nâng cao/ }));

    const url = new URL(push.mock.calls[0]![0] as string, "https://x.test");
    expect(url.pathname).toBe("/lessons/new");
    expect(url.searchParams.get("educationLevelCode")).toBe("lower_secondary");
    expect(url.searchParams.get("title")).toBe("Chủ đề nháp");
    // Empty fields must not be sent as blank params — the wizard treats them as prefills.
    expect(url.searchParams.has("gradeId")).toBe(false);
    expect(url.searchParams.has("subjectId")).toBe(false);
  });
});
