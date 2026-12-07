// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const routerPush = vi.fn();
const routerRefresh = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: routerPush, refresh: routerRefresh }),
}));

import { LicenseGateModal } from "../components/auth/license-gate-modal.js";

describe("LicenseGateModal", () => {
  afterEach(() => cleanup());

  it("requires an activation code or pricing choice before continuing", async () => {
    const onActivated = vi.fn();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      if (String(input).includes("/api/activation-promotion")) return new Response(JSON.stringify({}), { status: 200 });
      return new Response(JSON.stringify({ ok: true, plan: "pro" }), { status: 200 });
    });
    render(<LicenseGateModal userEmail="teacher@example.test" onActivated={onActivated} />);

    expect(screen.getByRole("heading", { name: "Bạn đã có mã kích hoạt chưa?" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Mã kích hoạt" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Mua gói cước" }).getAttribute("href")).toBe("/pricing?from=license");

    fireEvent.change(screen.getByRole("textbox", { name: "Mã kích hoạt" }), { target: { value: "1gv-pro-abc123" } });
    fireEvent.click(screen.getByRole("button", { name: "Kích hoạt mã" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/license/redeem", expect.objectContaining({ method: "POST" })));
    await waitFor(() => expect(onActivated).toHaveBeenCalled());
    fetchMock.mockRestore();
  });

  it("offers community and admin contact links for teachers without a code", () => {
    render(<LicenseGateModal userEmail="teacher@example.test" onActivated={vi.fn()} />);

    const community = screen.getByRole("link", { name: "Cộng đồng Zalo" });
    expect(community.getAttribute("href")).toBe("https://zalo.me/g/demo-community");
    expect(community.getAttribute("target")).toBe("_blank");

    const facebook = screen.getByRole("link", { name: "Nhóm Facebook" });
    expect(facebook.getAttribute("href")).toBe("https://www.facebook.com/groups/demo-community");
    expect(facebook.getAttribute("rel")).toContain("noreferrer");

    const admin = screen.getByRole("link", { name: "Liên hệ Admin qua Zalo" });
    expect(admin.getAttribute("href")).toBe("https://zalo.me/0900000000");
    expect(admin.getAttribute("target")).toBe("_blank");
  });
});
