// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import React from "react";
import { AdminTrialCampaigns } from "../components/admin/admin-trial-campaigns.js";
import type { AdminTrialCampaign, AdminTrialCampaignCode } from "../lib/admin/admin-trial-campaign-service.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const campaign: AdminTrialCampaign = {
  id: "22222222-2222-4222-8222-222222222222",
  name: "Dùng thử tháng 9",
  plan: "lite",
  durationDays: 30,
  codeCount: 1000,
  status: "active",
  createdAt: "2026-08-30T00:00:00.000Z",
  createdBy: "11111111-1111-4111-8111-111111111111",
  expiresAt: null,
  revokedAt: null,
  revokedBy: null,
  totalCount: 1000,
  availableCount: 763,
  redeemedCount: 237,
  revokedCount: 0,
};

const code: AdminTrialCampaignCode = {
  codeHash: "a".repeat(64),
  codeLabel: "Mã ••••aaaaaaaa",
  code: null,
  plan: "lite",
  durationDays: 30,
  status: "available",
  createdAt: "2026-08-30T00:00:00.000Z",
  expiresAt: null,
  redeemedAt: null,
  redeemedBy: null,
  redeemedByEmail: null,
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("AdminTrialCampaigns", () => {
  it("renders one compact campaign summary with aggregate counts", () => {
    render(<AdminTrialCampaigns initialCampaigns={[campaign]} />);

    expect(screen.getByRole("heading", { name: "Chiến dịch dùng thử" })).toBeTruthy();
    expect(screen.getAllByText("Dùng thử tháng 9")).toHaveLength(2);
    expect(screen.getAllByText((_, element) => element?.tagName === "P" && (element.textContent ?? "").includes("1.000 mã"))).toHaveLength(3);
    expect(screen.getAllByText((_, element) => element?.tagName === "P" && (element.textContent ?? "").includes("Đã dùng 237"))).toHaveLength(1);
    expect(screen.getAllByText((_, element) => element?.tagName === "P" && (element.textContent ?? "").includes("Còn lại 763"))).toHaveLength(1);
  });

  it("creates one batch, keeps plaintext in the current session, and downloads CSV", async () => {
    const generated = "1GV-LITE-ABCDEF123456789012";
    const created = { ...campaign, codeCount: 1, totalCount: 1, availableCount: 1, redeemedCount: 0 };
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json({ campaign: created, codes: [{ code: generated, codeHash: code.codeHash }] }, 201));
    const createObjectURL = vi.fn().mockReturnValue("blob:test");
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: createObjectURL });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    render(<AdminTrialCampaigns canManage />);

    fireEvent.click(screen.getByRole("button", { name: "Tạo chiến dịch" }));
    fireEvent.change(screen.getByLabelText("Tên chiến dịch"), { target: { value: "Dùng thử tháng 9" } });
    fireEvent.change(screen.getByLabelText("Số lượng mã"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Tạo chiến dịch dùng thử" }));

    expect(await screen.findByText(generated)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Tải CSV mã" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Tải CSV mã" }));
    expect(createObjectURL).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Đóng kết quả tạo mã" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Tải CSV: Dùng thử tháng 9" })[0]!);
    expect(createObjectURL).toHaveBeenCalledTimes(2);
  });

  it("opens paginated detail and copies a code from the current batch", async () => {
    const generated = "1GV-LITE-ABCDEF123456789012";
    const created = { ...campaign, codeCount: 1, totalCount: 1, availableCount: 1, redeemedCount: 0 };
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(json({ campaign: created, codes: [{ code: generated, codeHash: code.codeHash }] }, 201))
      .mockResolvedValueOnce(json({ campaign: created, codes: [code], page: 1, pageSize: 25, total: 1 }));
    render(<AdminTrialCampaigns canManage />);

    fireEvent.click(screen.getByRole("button", { name: "Tạo chiến dịch" }));
    fireEvent.change(screen.getByLabelText("Tên chiến dịch"), { target: { value: "Dùng thử tháng 9" } });
    fireEvent.change(screen.getByLabelText("Số lượng mã"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Tạo chiến dịch dùng thử" }));
    expect(await screen.findByText(generated)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Đóng kết quả tạo mã" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Xem chi tiết: Dùng thử tháng 9" })[0]!);

    expect(await screen.findByText("Mã ••••aaaaaaaa")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Sao chép mã: Mã ••••aaaaaaaa" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(generated));
  });

  it("gives the code drawer its own back button and numbered pages", async () => {
    const fetcher = vi.spyOn(globalThis, "fetch").mockResolvedValue(json({ campaign, codes: [code], page: 1, pageSize: 25, total: 60 }));
    render(<AdminTrialCampaigns initialCampaigns={[campaign]} />);

    fireEvent.click(screen.getAllByRole("button", { name: "Xem chi tiết: Dùng thử tháng 9" })[0]!);
    expect(await screen.findByText("Mã ••••aaaaaaaa")).toBeTruthy();

    // 60 codes over 25 per page: three reachable page buttons, no stepping.
    const pages = screen.getByRole("navigation", { name: "Phân trang mã kích hoạt" });
    fireEvent.click(within(pages).getByRole("button", { name: "Trang 3" }));
    await waitFor(() => expect(String(fetcher.mock.calls.at(-1)?.[0])).toContain("page=3"));

    fireEvent.click(screen.getByRole("button", { name: "Quay lại Admin Console" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("copies a server-decrypted code in a session that never created the campaign", async () => {
    // A reviewer opens the console fresh: there is no create-time plaintext in
    // memory, so the code has to come back from the campaign detail response.
    const stored = { ...code, code: "1GV-LITE-STOREDCODE00000000" };
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json({ campaign, codes: [stored], page: 1, pageSize: 25, total: 1 }));
    render(<AdminTrialCampaigns initialCampaigns={[campaign]} />);

    fireEvent.click(screen.getAllByRole("button", { name: `Xem chi tiết: ${campaign.name}` })[0]!);
    const copyButton = await screen.findByRole("button", { name: `Sao chép mã: ${code.codeLabel}` });
    expect(copyButton.hasAttribute("disabled")).toBe(false);
    fireEvent.click(copyButton);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(stored.code));
  });

  it("keeps copy disabled for a legacy code the server cannot read back", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json({ campaign, codes: [code], page: 1, pageSize: 25, total: 1 }));
    render(<AdminTrialCampaigns initialCampaigns={[campaign]} />);

    fireEvent.click(screen.getAllByRole("button", { name: `Xem chi tiết: ${campaign.name}` })[0]!);
    const copyButton = await screen.findByRole("button", { name: `Sao chép mã: ${code.codeLabel}` });
    expect(copyButton.hasAttribute("disabled")).toBe(true);
  });

  it("searches campaign summaries through the bounded list API", async () => {
    const other = { ...campaign, id: "33333333-3333-4333-8333-333333333333", name: "Chiến dịch trường A" };
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(json({ campaigns: [other], page: 1, pageSize: 20, total: 1 }));
    render(<AdminTrialCampaigns initialCampaigns={[campaign]} initialTotal={21} />);

    const input = screen.getByLabelText("Tìm chiến dịch");
    fireEvent.change(input, { target: { value: "trường A" } });
    fireEvent.submit(input.closest("form")!);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/admin/trial-campaigns?page=1&pageSize=20&q=tr%C6%B0%E1%BB%9Dng+A"));
    expect(await screen.findAllByText("Chiến dịch trường A")).toHaveLength(2);
  });

  it("keeps campaign detail readable while hiding every reviewer mutation", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json({ campaign, codes: [code], page: 1, pageSize: 25, total: 1 }));
    render(<AdminTrialCampaigns initialCampaigns={[campaign]} />);

    expect(screen.getAllByText(campaign.name).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Tạo chiến dịch" })).toBeNull();
    expect(screen.queryByRole("button", { name: `Thu hồi chiến dịch: ${campaign.name}` })).toBeNull();
    fireEvent.click(screen.getAllByRole("button", { name: `Xem chi tiết: ${campaign.name}` })[0]!);
    expect(await screen.findByText(code.codeLabel)).toBeTruthy();
    expect(screen.queryByRole("button", { name: `Thu hồi mã: ${code.codeLabel}` })).toBeNull();
    expect(screen.queryByRole("button", { name: "Thu hồi chiến dịch" })).toBeNull();
    expect(screen.queryByRole("button", { name: `Xóa hẳn chiến dịch: ${campaign.name}` })).toBeNull();
  });

  it("hard-deletes a campaign after the confirmation and drops it from the list", async () => {
    const revoked = { ...campaign, status: "revoked" as const };
    const fetchMock = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(json({ id: campaign.id, deletedCodeCount: 763, keptCodeCount: 237 }))
      .mockResolvedValueOnce(json({ campaigns: [], page: 1, pageSize: 20, total: 0 }));
    render(<AdminTrialCampaigns initialCampaigns={[revoked]} initialTotal={1} canManage />);

    fireEvent.click(screen.getAllByRole("button", { name: `Xóa hẳn chiến dịch: ${campaign.name}` })[0]!);
    expect(screen.getByRole("alertdialog", { name: "Xóa hẳn khỏi danh sách?" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Xác nhận xóa hẳn" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(`/api/admin/trial-campaigns/${campaign.id}`, { method: "DELETE" }));
    expect(await screen.findByText("Chưa có chiến dịch dùng thử. Hãy tạo lô mã đầu tiên.")).toBeTruthy();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("keeps the campaign listed and shows the reason when the delete fails", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json({ error: "not_found" }, 404));
    render(<AdminTrialCampaigns initialCampaigns={[campaign]} initialTotal={1} canManage />);

    fireEvent.click(screen.getAllByRole("button", { name: `Xóa hẳn chiến dịch: ${campaign.name}` })[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Xác nhận xóa hẳn" }));

    expect((await screen.findAllByText("Không tìm thấy chiến dịch.")).length).toBeGreaterThan(0);
    expect(screen.getAllByText(campaign.name).length).toBeGreaterThan(0);
  });
});
