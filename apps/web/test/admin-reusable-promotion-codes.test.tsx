// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AdminReusablePromotionCodes } from "../components/admin/admin-reusable-promotion-codes.js";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("AdminReusablePromotionCodes", () => {
  it("creates one reusable code and explains that each account can use it once", async () => {
    const code = "1GV-PROMO-ABC123";
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ promotionCode: { id: "code-1", name: "Tặng Pro", plan: "pro", durationDays: 30, status: "active", redeemedCount: 0 }, code }), { status: 201 }));
    render(<AdminReusablePromotionCodes canManage />);

    expect(screen.getByRole("heading", { name: "Mã khuyến mại dùng nhiều tài khoản" })).toBeTruthy();
    expect(screen.getByText(/mỗi tài khoản chỉ dùng một lần/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Tạo mã khuyến mại" }));
    fireEvent.change(screen.getByLabelText("Tên chương trình"), { target: { value: "Tặng Pro" } });
    fireEvent.click(screen.getByRole("button", { name: "Tạo mã" }));

    expect(await screen.findByText(code)).toBeTruthy();
    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/admin/promotion-codes", expect.objectContaining({ method: "POST" })));
  });

  it("lets Admin copy a saved code from the list at any time", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<AdminReusablePromotionCodes initialCodes={[{ id: "code-1", codeHash: "f".repeat(64), codeLabel: "Mã ••••ffffffff", code: "1GV-PROMO-SAVED1", name: "1GVZALO", plan: "pro", durationDays: 30, status: "active", startsAt: "2026-09-01T00:00:00.000Z", expiresAt: null, createdAt: "2026-09-01T00:00:00.000Z", createdBy: null, redeemedCount: 0, maxRedemptions: null }]} />);
    expect(screen.getByText("1GV-PROMO-SAVED1")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Sao chép mã 1GVZALO" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("1GV-PROMO-SAVED1"));
    expect(await screen.findByText("Đã sao chép")).toBeTruthy();
  });

  it("offers to regenerate a code that was stored hash-only", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const base = { id: "code-1", codeHash: "f".repeat(64), codeLabel: "Mã ••••ffffffff", name: "1GVZALO", plan: "pro" as const, durationDays: 30, status: "active" as const, startsAt: "2026-09-01T00:00:00.000Z", expiresAt: null, createdAt: "2026-09-01T00:00:00.000Z", createdBy: null, redeemedCount: 0, maxRedemptions: null };
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ promotionCode: { ...base, code: "1GV-PROMO-NEW1" } }), { status: 200 }));
    render(<AdminReusablePromotionCodes canManage initialCodes={[{ ...base, code: null }]} />);
    fireEvent.click(screen.getByRole("button", { name: "Tạo lại mã để copy" }));
    fireEvent.click(screen.getByRole("button", { name: "Tạo mã mới" }));
    expect(await screen.findByText("1GV-PROMO-NEW1")).toBeTruthy();
    expect(fetch).toHaveBeenCalledWith("/api/admin/promotion-codes", expect.objectContaining({ method: "PATCH", body: JSON.stringify({ id: "code-1", regenerate: true }) }));
  });

  it("lets Admin choose the code text when regenerating", async () => {
    const base = { id: "code-1", codeHash: "f".repeat(64), codeLabel: "Mã ••••ffffffff", name: "1GVZALO", plan: "pro" as const, durationDays: 30, status: "active" as const, startsAt: "2026-09-01T00:00:00.000Z", expiresAt: null, createdAt: "2026-09-01T00:00:00.000Z", createdBy: null, redeemedCount: 0, maxRedemptions: null };
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ promotionCode: { ...base, code: "1GVZALO2026" } }), { status: 200 }));
    render(<AdminReusablePromotionCodes canManage initialCodes={[{ ...base, code: null }]} />);
    fireEvent.click(screen.getByRole("button", { name: "Tạo lại mã để copy" }));
    fireEvent.change(screen.getByLabelText("Mã muốn đặt"), { target: { value: "1gvzalo2026" } });
    fireEvent.click(screen.getByRole("button", { name: "Tạo mã mới" }));
    expect(await screen.findByText("1GVZALO2026")).toBeTruthy();
    expect(fetch).toHaveBeenCalledWith("/api/admin/promotion-codes", expect.objectContaining({ body: JSON.stringify({ id: "code-1", regenerate: true, code: "1GVZALO2026" }) }));
  });

  it("sends the chosen code and usage limit when creating", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ promotionCode: { id: "code-2", name: "Tặng Pro", plan: "pro", durationDays: 30, status: "active", redeemedCount: 0, maxRedemptions: 50 }, code: "1GVZALO2026" }), { status: 201 }));
    render(<AdminReusablePromotionCodes canManage />);
    fireEvent.click(screen.getByRole("button", { name: "Tạo mã khuyến mại" }));
    fireEvent.change(screen.getByLabelText("Tên chương trình"), { target: { value: "Tặng Pro" } });
    fireEvent.change(screen.getByLabelText("Giới hạn số lượt dùng"), { target: { value: "50" } });
    fireEvent.change(screen.getByLabelText("Mã tự đặt"), { target: { value: "1gvzalo2026" } });
    fireEvent.click(screen.getByRole("button", { name: "Tạo mã" }));

    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/admin/promotion-codes", expect.objectContaining({ body: expect.stringContaining('"code":"1GVZALO2026"') })));
    expect((fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls[0]![1]).toMatchObject({ body: expect.stringContaining('"maxRedemptions":50') });
    expect(await screen.findByText("0 / 50 tài khoản")).toBeTruthy();
  });

  it("warns when the chosen code is already taken", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ error: "code_taken" }), { status: 409 }));
    render(<AdminReusablePromotionCodes canManage />);
    fireEvent.click(screen.getByRole("button", { name: "Tạo mã khuyến mại" }));
    fireEvent.change(screen.getByLabelText("Tên chương trình"), { target: { value: "Tặng Pro" } });
    fireEvent.change(screen.getByLabelText("Mã tự đặt"), { target: { value: "1GVZALO" } });
    fireEvent.click(screen.getByRole("button", { name: "Tạo mã" }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "Mã này đã có người dùng — hãy đặt mã khác.");
  });
});
