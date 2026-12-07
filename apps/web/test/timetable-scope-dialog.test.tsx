// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import React from "react";
import { ScopeDialog } from "../components/timetable/scope-dialog.js";

afterEach(cleanup);

describe("ScopeDialog", () => {
  it("offers the three Google Calendar choices when editing", () => {
    render(<ScopeDialog mode="edit" saving={false} onChoose={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByText("Chỉ buổi này")).toBeTruthy();
    expect(screen.getByText("Từ buổi này trở đi")).toBeTruthy();
    expect(screen.getByText("Tất cả các buổi")).toBeTruthy();
  });

  it("uses delete wording when deleting", () => {
    render(<ScopeDialog mode="delete" saving={false} onChoose={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByText("Xoá tiết học lặp lại")).toBeTruthy();
  });

  it("reports the chosen scope", () => {
    const onChoose = vi.fn();
    render(<ScopeDialog mode="edit" saving={false} onChoose={onChoose} onCancel={vi.fn()} />);
    fireEvent.click(screen.getByText("Từ buổi này trở đi"));
    expect(onChoose).toHaveBeenCalledWith("future");
  });

  it("cancels without choosing", () => {
    const onCancel = vi.fn();
    render(<ScopeDialog mode="edit" saving={false} onChoose={vi.fn()} onCancel={onCancel} />);
    fireEvent.click(screen.getByText("Huỷ"));
    expect(onCancel).toHaveBeenCalled();
  });

  it("disables every choice and Huỷ while a chosen scope's write is in flight", () => {
    const onChoose = vi.fn();
    const onCancel = vi.fn();
    render(<ScopeDialog mode="edit" saving={true} onChoose={onChoose} onCancel={onCancel} />);

    const oneButton = screen.getByRole("button", { name: /Chỉ buổi này/ }) as HTMLButtonElement;
    const futureButton = screen.getByRole("button", { name: /Từ buổi này trở đi/ }) as HTMLButtonElement;
    const allButton = screen.getByRole("button", { name: /Tất cả các buổi/ }) as HTMLButtonElement;
    const cancelButton = screen.getByRole("button", { name: "Huỷ" }) as HTMLButtonElement;

    expect(oneButton.disabled).toBe(true);
    expect(futureButton.disabled).toBe(true);
    expect(allButton.disabled).toBe(true);
    expect(cancelButton.disabled).toBe(true);

    fireEvent.click(futureButton);
    fireEvent.click(cancelButton);
    expect(onChoose).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("shows the inline error for a write that failed after a scope was chosen", () => {
    render(<ScopeDialog mode="edit" saving={false} error="Không lưu được thay đổi. Vui lòng thử lại."
                         onChoose={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByRole("alert").textContent).toBe("Không lưu được thay đổi. Vui lòng thử lại.");
  });

  it("moves focus into the dialog on mount and closes on Escape", () => {
    const onCancel = vi.fn();
    render(<ScopeDialog mode="edit" saving={false} onChoose={vi.fn()} onCancel={onCancel} />);

    const dialog = screen.getByRole("dialog");
    expect(document.activeElement).toBe(dialog);

    fireEvent.keyDown(document, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("uses an alpha-capable backdrop colour, not the var()-backed ink palette", () => {
    // `ink` is a var()-backed Tailwind palette here; an alpha suffix on it
    // (bg-ink-900/40) compiles to no CSS rule at all, leaving the backdrop
    // fully transparent. This only pins the class string — jsdom does not
    // run Tailwind, so it can't see the resulting colour itself.
    render(<ScopeDialog mode="edit" saving={false} onChoose={vi.fn()} onCancel={vi.fn()} />);
    const dialog = screen.getByRole("dialog");
    expect(dialog.className).toContain("bg-black/40");
    expect(dialog.className).not.toContain("bg-ink-900/40");
  });
});
