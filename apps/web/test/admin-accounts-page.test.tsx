// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import React from "react";
import { AdminAccountsPage } from "../components/admin/admin-accounts-page.js";
import type { AdminAccount } from "../lib/admin/admin-account-service.js";
import type { AdminActivationCode } from "../lib/admin/admin-activation-code-service.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const account: AdminAccount = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "teacher@example.test",
  fullName: "Cô Giáo Viên",
  school: "THCS Nguyễn Du",
  role: "Giáo viên",
  plan: "free",
  subscriptionStatus: "active",
  expiresAt: null,
  accountStatus: "active",
  createdAt: "2026-08-01T08:00:00Z",
  lastSignInAt: "2026-08-28T08:00:00Z",
  deletionRequestedAt: null,
  purgeAfter: null,
};

const activationCode: AdminActivationCode = {
  codeHash: "a".repeat(64),
  codeLabel: "Mã ••••aaaaaaaa",
  plan: "pro",
  durationDays: 30,
  status: "available",
  createdAt: "2026-08-29T08:00:00Z",
  expiresAt: "2026-09-28T23:59:59Z",
  redeemedAt: null,
  redeemedBy: null,
  redeemedByEmail: null,
  redeemedCount: 0,
};

function mockJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("AdminAccountsPage", () => {
  it("synchronously fences a pre-save page read before effect cleanup and retains the saved row if refresh fails", async () => {
    const page = { accounts: [account], total: 1, page: 1, pageSize: 20, summary: { total: 1, active: 1, needsAttention: 0 } };
    const saved = { ...account, fullName: "Tên xác nhận mới" };
    let finishRead!: (response: Response) => void;
    let finishSave!: (response: Response) => void;
    let oldSignal: AbortSignal | undefined;
    vi.spyOn(globalThis, "fetch")
      .mockImplementationOnce((_url, init) => { oldSignal = init?.signal as AbortSignal; return new Promise(resolve => { finishRead = resolve; }); })
      // Opening the drawer reloads that account; a failed reload keeps the row.
      .mockImplementationOnce(() => Promise.resolve(mockJsonResponse({}, 500)))
      .mockImplementationOnce(() => new Promise(resolve => { finishSave = resolve; }))
      .mockResolvedValue(mockJsonResponse({}, 500));
    render(<AdminAccountsPage accounts={[account]} accountPage={page} canManagePlatform />);
    fireEvent.change(screen.getByRole("searchbox", { name: "Tìm tài khoản" }), { target: { value: "teacher" } });
    await waitFor(() => expect(oldSignal).toBeDefined());
    fireEvent.click(screen.getByRole("button", { name: "Xem hồ sơ: Cô Giáo Viên" }));
    fireEvent.click(screen.getByRole("button", { name: "Sửa thông tin" }));
    fireEvent.change(screen.getByLabelText("Họ và tên"), { target: { value: saved.fullName } });
    fireEvent.click(screen.getByRole("button", { name: "Lưu thông tin" }));
    await act(async () => {
      finishSave({ ok: true, json: async () => ({ account: saved }) } as Response);
      for (let index = 0; index < 10; index += 1) await Promise.resolve();
      expect(oldSignal?.aborted).toBe(true);
      finishRead(mockJsonResponse(page));
    });
    await screen.findByText("Không tải được tài khoản. Bạn có thể thử lại.");
    expect(screen.getByRole("button", { name: `Xem hồ sơ: ${saved.fullName}` })).toBeTruthy();
  });

  it("shows exact totals and searches the server beyond the initial page while retaining rows during the request", async () => {
    let finish!: (value: Response) => void;
    const fetcher = vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    render(<AdminAccountsPage accounts={[account]} accountPage={{ accounts: [account], total: 125, page: 1, pageSize: 20, summary: { total: 125, active: 123, needsAttention: 2 } }} />);
    expect(screen.getByText("125")).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox", { name: "Tìm tài khoản" }), { target: { value: "another" } });
    await waitFor(() => expect(fetcher).toHaveBeenCalled());
    expect(String(fetcher.mock.calls[0]?.[0])).toContain("search=another");
    expect(screen.getAllByText("Cô Giáo Viên").length).toBeGreaterThan(0);
    finish(mockJsonResponse({ accounts: [{ ...account, id: "other", fullName: "Cô khác", email: "another@example.test" }], total: 1, page: 1, pageSize: 20, summary: { total: 125, active: 123, needsAttention: 2 } }));
    expect((await screen.findAllByText("Cô khác")).length).toBeGreaterThan(0);
    expect((screen.getByRole("searchbox", { name: "Tìm tài khoản" }) as HTMLInputElement).value).toBe("another");
    expect(screen.getByText("Trang 1 / 1 · 1 tài khoản")).toBeTruthy();
  });
  it("breaks the inventory down by plan and shows how many accounts wait for deletion", () => {
    const summary = { total: 31, active: 29, needsAttention: 2, pendingDeletion: 1, plans: { free: 16, lite: 0, medium: 0, pro: 15, max: 0 } };
    render(<AdminAccountsPage accounts={[account]} accountPage={{ accounts: [account], total: 31, page: 1, pageSize: 20, summary }} />);

    const breakdown = screen.getByRole("group", { name: "Tài khoản theo gói" });
    expect(within(breakdown).getByText("Chưa kích hoạt").nextElementSibling?.textContent).toBe("16");
    expect(within(breakdown).getByText("Pro").nextElementSibling?.textContent).toBe("15");
    expect(within(breakdown).getByText("Chờ xóa").nextElementSibling?.textContent).toBe("1");
  });

  it("filters by plan from the breakdown chip and clears it on a second click", async () => {
    const summary = { total: 31, active: 29, needsAttention: 2, pendingDeletion: 1, plans: { free: 16, lite: 0, medium: 0, pro: 15, max: 0 } };
    const fetcher = vi.spyOn(globalThis, "fetch").mockResolvedValue(mockJsonResponse({ accounts: [account], total: 15, page: 1, pageSize: 20, summary }));
    render(<AdminAccountsPage accounts={[account]} accountPage={{ accounts: [account], total: 31, page: 1, pageSize: 20, summary }} />);

    const chip = screen.getByRole("button", { name: "Lọc theo gói Pro" });
    fireEvent.click(chip);
    await waitFor(() => expect(fetcher).toHaveBeenCalled());
    expect(String(fetcher.mock.calls[0]?.[0])).toContain("plan=pro");
    expect(screen.getByRole("button", { name: "Lọc theo gói Pro", pressed: true })).toBeTruthy();
    // The select mirrors the chip so both controls always agree.
    expect((screen.getByRole("combobox", { name: "Gói dịch vụ" }) as HTMLSelectElement).value).toBe("Pro");

    fireEvent.click(screen.getByRole("button", { name: "Lọc theo gói Pro" }));
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
    expect(String(fetcher.mock.calls[1]?.[0])).toContain("plan=all");
  });

  it("jumps straight to a page number instead of stepping through Trang sau", async () => {
    const fetcher = vi.spyOn(globalThis, "fetch").mockResolvedValue(mockJsonResponse({ accounts: [account], total: 125, page: 3, pageSize: 20, summary: { total: 125, active: 125, needsAttention: 0 } }));
    render(<AdminAccountsPage accounts={[account]} accountPage={{ accounts: [account], total: 125, page: 1, pageSize: 20, summary: { total: 125, active: 125, needsAttention: 0 } }} />);

    const pages = screen.getByRole("navigation", { name: "Phân trang tài khoản" });
    expect(within(pages).getByRole("button", { name: "Trang 1", current: "page" })).toBeTruthy();
    fireEvent.click(within(pages).getByRole("button", { name: "Trang 3" }));

    await waitFor(() => expect(fetcher).toHaveBeenCalled());
    expect(String(fetcher.mock.calls[0]?.[0])).toContain("page=3");
  });

  it("copies the one-time plaintext code from the creation dialog", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const generated = "1GV-PRO-ABCDEF123456789012";
    vi.spyOn(globalThis, "fetch").mockResolvedValue(mockJsonResponse({ code: generated, codeHash: "b".repeat(64), plan: "pro", durationDays: 30, createdAt: "2026-08-30T00:00:00Z" }, 201));
    render(<AdminAccountsPage canManagePlatform />);

    fireEvent.click(screen.getByRole("button", { name: /Tạo mã kích hoạt/ }));
    fireEvent.click(screen.getByRole("button", { name: "Tạo mã" }));
    expect(await screen.findByText(generated)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Sao chép mã kích hoạt" }));

    await waitFor(() => expect(writeText).toHaveBeenCalledWith(generated));
    expect((await screen.findByRole("status")).textContent).toContain("Đã sao chép mã");
  });

  it("places a copy action before edit for a code created in the current session", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const generated = "1GV-PRO-COPYTHIS123456789012";
    vi.spyOn(globalThis, "fetch").mockResolvedValue(mockJsonResponse({ code: generated, codeHash: "b".repeat(64), plan: "pro", durationDays: 30, createdAt: "2026-08-30T00:00:00Z" }, 201));
    render(<AdminAccountsPage canManagePlatform />);

    fireEvent.click(screen.getByRole("button", { name: /Tạo mã kích hoạt/ }));
    fireEvent.click(screen.getByRole("button", { name: "Tạo mã" }));
    expect(await screen.findByText(generated)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Đóng tạo mã" }));

    const copyButtons = await screen.findAllByRole("button", { name: "Sao chép mã kích hoạt: Mã ••••bbbbbbbb" });
    expect(copyButtons).toHaveLength(2);
    const copyButton = copyButtons[0]!;
    const actionButtons = copyButton.parentElement?.querySelectorAll("button");
    expect(actionButtons?.[0]).toBe(copyButton);
    expect(actionButtons?.[1]?.getAttribute("aria-label")).toBe("Sửa mã: Mã ••••bbbbbbbb");

    fireEvent.click(copyButton);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(generated));
  });

  it("renders activation-code usage and supports metadata edits without exposing plaintext", async () => {
    const updated = { ...activationCode, plan: "max" as const, durationDays: 90 };
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(mockJsonResponse({ activationCode: updated }));
    render(<AdminAccountsPage accounts={[account]} activationCodes={[activationCode]} canManagePlatform />);

    expect(screen.getByRole("heading", { name: "Quản lý mã kích hoạt" })).toBeTruthy();
    expect(screen.getAllByText("Mã ••••aaaaaaaa").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Đã dùng 0 tài khoản").length).toBeGreaterThan(0);
    expect(screen.queryByText("1GV-PRO-SECRET-PLAINTEXT")).toBeNull();

    fireEvent.click(screen.getAllByRole("button", { name: "Sửa mã: Mã ••••aaaaaaaa" })[0]!);
    fireEvent.change(screen.getByLabelText("Gói mã kích hoạt"), { target: { value: "max" } });
    fireEvent.change(screen.getByLabelText("Thời hạn mã kích hoạt"), { target: { value: "90" } });
    fireEvent.click(screen.getByRole("button", { name: "Lưu thay đổi" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/admin/activation-codes", expect.objectContaining({ method: "PATCH" })));
    expect((await screen.findAllByText("Team")).length).toBeGreaterThan(0);
  });

  it("shows which real account redeemed a code", () => {
    const redeemed = { ...activationCode, status: "redeemed" as const, redeemedAt: "2026-08-30T01:00:00Z", redeemedBy: account.id, redeemedByEmail: account.email, redeemedCount: 1 };
    render(<AdminAccountsPage activationCodes={[redeemed]} canManagePlatform />);
    expect(screen.getAllByText("Đã dùng 1 tài khoản").length).toBeGreaterThan(0);
    expect(screen.getAllByText(`Tài khoản: ${account.email}`).length).toBeGreaterThan(0);
    const revokeButtons = screen.getAllByRole("button", { name: "Xóa/thu hồi mã: Mã ••••aaaaaaaa" });
    expect(revokeButtons.length).toBeGreaterThan(0);
    expect((revokeButtons[0] as HTMLButtonElement).disabled).toBe(true);
  });

  it("requires an explicit confirmation before revoking an available activation code", async () => {
    const revoked = { ...activationCode, status: "revoked" as const };
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(mockJsonResponse({ activationCode: revoked }));
    render(<AdminAccountsPage activationCodes={[activationCode]} canManagePlatform />);

    fireEvent.click(screen.getAllByRole("button", { name: "Xóa/thu hồi mã: Mã ••••aaaaaaaa" })[0]!);
    expect(screen.getByRole("dialog", { name: "Xóa mã kích hoạt?" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Xác nhận xóa mã" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/admin/activation-codes", expect.objectContaining({ method: "DELETE" })));
    expect((await screen.findAllByText("Đã thu hồi")).length).toBeGreaterThan(0);
  });

  it("exposes add and destructive account actions from the mobile card", () => {
    render(<AdminAccountsPage accounts={[account]} canManagePlatform />);

    expect(screen.getAllByRole("button", { name: "Tạo tài khoản" }).length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole("button", { name: "Tạo tài khoản" })[0]!);
    expect(screen.getByRole("dialog", { name: "Tạo tài khoản" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Đóng tạo tài khoản" }));

    fireEvent.click(screen.getByRole("button", { name: "Sửa tài khoản: Cô Giáo Viên" }));
    expect(screen.getByLabelText("Họ và tên")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Đóng chi tiết tài khoản" }));

    fireEvent.click(screen.getByRole("button", { name: "Xóa tài khoản: Cô Giáo Viên" }));
    expect(screen.getByLabelText("Nhập email để xác nhận")).toBeTruthy();
  });

  it("creates a real account with email, password, plan, and role then adds it to the list", async () => {
    const created = { ...account, id: "22222222-2222-4222-8222-222222222222", email: "new.teacher@example.test", plan: "pro" as const, role: "Giáo viên" as const };
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(mockJsonResponse({ account: created }, 201));
    render(<AdminAccountsPage accounts={[account]} canManagePlatform />);

    fireEvent.click(screen.getAllByRole("button", { name: "Tạo tài khoản" })[0]!);
    expect(screen.queryByRole("option", { name: "Quản trị viên cao nhất" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Email đăng nhập"), { target: { value: created.email } });
    fireEvent.change(screen.getByLabelText("Mật khẩu đăng nhập"), { target: { value: "Passw0rd!" } });
    fireEvent.change(screen.getByLabelText("Gói tài khoản"), { target: { value: "pro" } });
    fireEvent.change(screen.getByLabelText("Thời gian sử dụng"), { target: { value: "3" } });
    expect(screen.getByText(/dùng 3 tháng kể từ hôm nay/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Vai trò tài khoản"), { target: { value: "teacher" } });
    fireEvent.click(within(screen.getByRole("dialog", { name: "Tạo tài khoản" })).getByRole("button", { name: "Tạo tài khoản" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/admin/accounts", expect.objectContaining({ method: "POST" })));
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({ email: created.email, password: "Passw0rd!", plan: "pro", role: "teacher", months: 3 });
    expect((await screen.findAllByText(created.email)).length).toBeGreaterThan(0);
    expect((await screen.findByRole("status")).textContent).toMatch(/đã tạo tài khoản/i);
  });

  it("keeps the primary administrator editable while protecting its role and identity", () => {
    const primaryAdmin: AdminAccount = {
      ...account,
      email: "root-admin@example.test",
      fullName: "Quản trị hệ thống",
      role: "Quản trị viên cao nhất",
    };
    render(<AdminAccountsPage accounts={[primaryAdmin]} canManagePlatform />);

    fireEvent.click(screen.getByRole("button", { name: "Xem hồ sơ: Quản trị hệ thống" }));
    fireEvent.click(screen.getByRole("button", { name: "Sửa thông tin" }));

    expect(screen.getByLabelText("Họ và tên")).toBeTruthy();
    expect(screen.getByText(/vai trò này được bảo vệ/i)).toBeTruthy();
    expect(screen.queryByLabelText("Vai trò tài khoản")).toBeNull();
    expect(screen.queryByRole("button", { name: "Khóa đăng nhập" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Xóa vĩnh viễn" })).toBeNull();
  });

  it("flags a lapsed subscription in the list instead of showing the account as healthy", async () => {
    const lapsed: AdminAccount = { ...account, plan: "lite", subscriptionStatus: "active", expiresAt: "2025-01-01T00:00:00Z" };
    render(<AdminAccountsPage accounts={[lapsed]} canManagePlatform />);

    expect(screen.getAllByText("Gói đã hết hạn").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Hết hạn 01\/01\/2025/).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: "Xem hồ sơ: Cô Giáo Viên" }));
    expect(screen.getAllByText(/Gói Lite · Đã hết hạn/).length).toBeGreaterThan(0);
  });

  it("hiện hạn xóa và đổi Vùng nguy hiểm thành nút khôi phục", async () => {
    const queued: AdminAccount = {
      ...account,
      deletionRequestedAt: "2026-09-05T08:00:00Z",
      purgeAfter: new Date(Date.now() + 5 * 86_400_000).toISOString(),
    };
    render(<AdminAccountsPage accounts={[queued]} canManagePlatform />);

    expect(screen.getAllByText(/Chờ xóa · còn 5 ngày/).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: "Xem hồ sơ: Cô Giáo Viên" }));
    expect(screen.getByRole("button", { name: "Khôi phục tài khoản" })).toBeTruthy();
    expect(screen.queryByText("Vùng nguy hiểm")).toBeNull();
  });

  it("gọi API khôi phục và bỏ trạng thái chờ xóa khỏi danh sách", async () => {
    const queued: AdminAccount = {
      ...account,
      purgeAfter: new Date(Date.now() + 5 * 86_400_000).toISOString(),
    };
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(mockJsonResponse({ account }));
    render(<AdminAccountsPage accounts={[queued]} canManagePlatform />);

    fireEvent.click(screen.getByRole("button", { name: "Xem hồ sơ: Cô Giáo Viên" }));
    fireEvent.click(screen.getByRole("button", { name: "Khôi phục tài khoản" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      `/api/admin/accounts/${account.id}/restore`,
      expect.objectContaining({ method: "POST" }),
    ));
    await waitFor(() => expect(screen.queryByText(/Chờ xóa · còn/)).toBeNull());
  });

  it("xóa ngay: đòi đúng email rồi gọi API purge và bỏ tài khoản khỏi danh sách", async () => {
    const queued: AdminAccount = {
      ...account,
      purgeAfter: new Date(Date.now() + 5 * 86_400_000).toISOString(),
    };
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(mockJsonResponse({ purged: true }));
    render(<AdminAccountsPage accounts={[queued]} canManagePlatform />);

    fireEvent.click(screen.getByRole("button", { name: "Xem hồ sơ: Cô Giáo Viên" }));
    fireEvent.click(screen.getByRole("button", { name: "Xóa ngay vĩnh viễn" }));

    const confirm = screen.getByLabelText("Nhập email để xác nhận xóa ngay");
    fireEvent.change(confirm, { target: { value: "sai@example.test" } });
    expect(screen.getByRole("button", { name: "Xác nhận xóa ngay" })).toHaveProperty("disabled", true);

    fireEvent.change(confirm, { target: { value: account.email } });
    fireEvent.click(screen.getByRole("button", { name: "Xác nhận xóa ngay" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      `/api/admin/accounts/${account.id}/purge`,
      expect.objectContaining({ method: "POST", body: JSON.stringify({ confirmEmail: account.email }) }),
    ));
    await waitFor(() => expect(screen.queryByText("Cô Giáo Viên")).toBeNull());
  });

  it("renders real initial rows and saves profile updates", async () => {
    const updated = { ...account, fullName: "Cô Giáo Viên Mới", school: "THPT Lê Quý Đôn" };
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(mockJsonResponse({ account: updated }));
    render(<AdminAccountsPage accounts={[account]} canManagePlatform />);

    expect(screen.getAllByText("teacher@example.test").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Chưa kích hoạt").length).toBeGreaterThan(1);
    expect(screen.queryByText("Miễn phí")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Xem hồ sơ: Cô Giáo Viên" }));
    fireEvent.click(screen.getByRole("button", { name: "Sửa thông tin" }));
    fireEvent.change(screen.getByLabelText("Họ và tên"), { target: { value: "Cô Giáo Viên Mới" } });
    fireEvent.change(screen.getByLabelText("Trường học"), { target: { value: "THPT Lê Quý Đôn" } });
    fireEvent.click(screen.getByRole("button", { name: "Lưu thông tin" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      `/api/admin/accounts/${account.id}`,
      expect.objectContaining({ method: "PATCH" }),
    ));
    expect((await screen.findAllByText("Cô Giáo Viên Mới")).length).toBeGreaterThan(0);
  });

  it("lets an admin save the selected account role through the guarded PATCH route", async () => {
    const updated = { ...account, role: "Kiểm duyệt viên" as const };
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(mockJsonResponse({ account: updated }));
    render(<AdminAccountsPage accounts={[account]} canManagePlatform />);

    fireEvent.click(screen.getByRole("button", { name: "Xem hồ sơ: Cô Giáo Viên" }));
    fireEvent.click(screen.getByRole("button", { name: "Sửa thông tin" }));
    expect(screen.getByRole("option", { name: "Kiểm duyệt viên" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "Quản trị viên cao nhất" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Vai trò tài khoản"), { target: { value: "content_reviewer" } });
    fireEvent.click(screen.getByRole("button", { name: "Lưu vai trò" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      `/api/admin/accounts/${account.id}`,
      expect.objectContaining({ method: "PATCH", body: JSON.stringify({ role: "content_reviewer" }) }),
    ));
    expect((await screen.findAllByText("Kiểm duyệt viên")).length).toBeGreaterThan(0);
  });

  it("shows the plan the app enforces and renews it from the current expiry", async () => {
    vi.useFakeTimers({ now: new Date("2026-09-13T09:49:00.000Z"), toFake: ["Date"] });
    try {
      // The list row is the drifted projection; the detail read carries the real dates.
      const listed: AdminAccount = { ...account, fullName: "Nam Khánh", plan: "pro", expiresAt: null };
      const detailed: AdminAccount = {
        ...listed,
        startsAt: "2026-08-30T14:26:30.657Z",
        expiresAt: "2026-09-30T14:26:30.657Z",
        billingCycle: "MONTHLY",
        activationSource: "MANUAL",
      };
      const renewed: AdminAccount = { ...detailed, expiresAt: "2026-10-30T16:59:59.000Z" };
      const fetchMock = vi.spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(mockJsonResponse({ account: detailed }))
        .mockResolvedValueOnce(mockJsonResponse({ account: renewed }))
        .mockResolvedValue(mockJsonResponse({}, 500));
      render(<AdminAccountsPage accounts={[listed]} canManagePlatform />);

      fireEvent.click(screen.getByRole("button", { name: "Xem hồ sơ: Nam Khánh" }));
      const current = await screen.findByRole("region", { name: "Gói đang sử dụng" });
      await waitFor(() => expect(within(current).getByText("30/09/2026")).toBeTruthy());
      expect(within(current).getByText("30/08/2026")).toBeTruthy();
      expect(within(current).getByText("1 tháng (31 ngày)")).toBeTruthy();
      expect(within(current).getByText("Còn 17 ngày")).toBeTruthy();
      expect(within(current).getByText("Admin cấp / mã kích hoạt")).toBeTruthy();
      expect((screen.getByLabelText("Ngày kích hoạt") as HTMLInputElement).value).toBe("2026-08-30");
      expect((screen.getByLabelText("Ngày hết hạn") as HTMLInputElement).value).toBe("2026-09-30");

      fireEvent.click(screen.getByRole("button", { name: "+1 tháng" }));
      expect((screen.getByLabelText("Ngày hết hạn") as HTMLInputElement).value).toBe("2026-10-30");
      expect(screen.getByText("2 tháng (61 ngày)")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Cập nhật gói" }));

      await waitFor(() => expect(fetchMock).toHaveBeenNthCalledWith(2, `/api/admin/accounts/${listed.id}`, expect.objectContaining({ method: "PATCH" })));
      // Only the edited day is sent; the untouched activation keeps its instant.
      expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toEqual({
        plan: "pro",
        subscriptionStatus: "active",
        expiresAt: "2026-10-30T16:59:59.000Z",
      });
      await waitFor(() => expect(within(current).getByText("30/10/2026")).toBeTruthy());
    } finally {
      vi.useRealTimers();
    }
  });

  it("renews a filtered selection in bulk after a confirmation that previews the dates", async () => {
    vi.useFakeTimers({ now: new Date("2026-09-13T09:49:00.000Z"), toFake: ["Date"] });
    try {
      const running: AdminAccount = { ...account, id: "11111111-1111-4111-8111-111111111111", fullName: "Cô Chạy", plan: "pro", expiresAt: "2026-09-30T14:26:30.000Z" };
      const lapsed: AdminAccount = { ...account, id: "22222222-2222-4222-8222-222222222222", fullName: "Thầy Hết", email: "het@example.test", plan: "pro", expiresAt: "2026-09-01T00:00:00.000Z" };
      const free: AdminAccount = { ...account, id: "33333333-3333-4333-8333-333333333333", fullName: "Chưa Mua", email: "free@example.test" };
      const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(mockJsonResponse({
        results: [
          { userId: running.id, status: "renewed", account: { ...running, expiresAt: "2026-12-30T16:59:59.000Z" }, previousExpiresAt: running.expiresAt },
          { userId: lapsed.id, status: "renewed", account: { ...lapsed, expiresAt: "2026-12-13T16:59:59.000Z" }, previousExpiresAt: lapsed.expiresAt },
          { userId: free.id, status: "skipped", reason: "free_plan", email: free.email },
        ],
      }));
      render(<AdminAccountsPage accounts={[running, lapsed, free]} canManagePlatform />);

      expect(screen.queryByRole("region", { name: "Thao tác hàng loạt" })).toBeNull();
      fireEvent.click(screen.getByRole("checkbox", { name: "Chọn tất cả tài khoản trên trang" }));
      const bar = screen.getByRole("region", { name: "Thao tác hàng loạt" });
      expect(within(bar).getByText("Đã chọn 3 tài khoản")).toBeTruthy();
      fireEvent.click(screen.getByRole("checkbox", { name: "Chọn tài khoản: Chưa Mua" }));
      expect(within(bar).getByText("Đã chọn 2 tài khoản")).toBeTruthy();
      fireEvent.click(screen.getByRole("checkbox", { name: "Chọn tài khoản: Chưa Mua" }));

      fireEvent.click(within(bar).getByRole("button", { name: "+3 tháng" }));
      const dialog = screen.getByRole("dialog", { name: "Gia hạn 3 tài khoản thêm 3 tháng?" });
      expect(fetchMock).not.toHaveBeenCalled();
      // Running plan counts from its own expiry, lapsed from today, free is skipped.
      expect(within(dialog).getByText("30/12/2026")).toBeTruthy();
      expect(within(dialog).getByText("13/12/2026")).toBeTruthy();
      expect(within(dialog).getByText("Bỏ qua · Chưa kích hoạt gói")).toBeTruthy();

      fireEvent.click(within(dialog).getByRole("button", { name: "Xác nhận gia hạn" }));
      await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/admin/accounts/bulk-renew", expect.objectContaining({ method: "POST" })));
      expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
        userIds: [running.id, lapsed.id, free.id],
        mode: "extend",
        months: 3,
      });
      expect(await within(bar).findByText("Đã gia hạn 2 tài khoản · Bỏ qua 1")).toBeTruthy();
      expect(within(bar).getByText("free@example.test: Chưa kích hoạt gói")).toBeTruthy();
      expect(screen.queryByRole("dialog")).toBeNull();
      // Renewed accounts leave the selection; the skipped one stays for follow-up.
      expect(within(bar).getByText("Đã chọn 1 tài khoản")).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("queues selected accounts for deletion only after typing XOA", async () => {
    const first: AdminAccount = { ...account, id: "11111111-1111-4111-8111-111111111111", fullName: "Cô Một", email: "mot@example.test", plan: "pro", expiresAt: "2099-01-01T00:00:00.000Z" };
    const second: AdminAccount = { ...account, id: "22222222-2222-4222-8222-222222222222", fullName: "Thầy Hai", email: "hai@example.test" };
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(mockJsonResponse({
      results: [
        { userId: first.id, status: "queued", account: { ...first, accountStatus: "locked", deletionRequestedAt: "2026-09-13T10:00:00Z", purgeAfter: "2026-09-20T10:00:00Z" } },
        { userId: second.id, status: "skipped", reason: "already_pending", email: second.email },
      ],
    }));
    render(<AdminAccountsPage accounts={[first, second]} canManagePlatform />);

    fireEvent.click(screen.getByRole("checkbox", { name: "Chọn tài khoản: Cô Một" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Chọn tài khoản: Thầy Hai" }));
    const bar = screen.getByRole("region", { name: "Thao tác hàng loạt" });
    fireEvent.click(within(bar).getByRole("button", { name: "Xóa 2 tài khoản" }));

    const dialog = screen.getByRole("dialog", { name: "Xóa 2 tài khoản?" });
    expect(within(dialog).getByText("Cô Một · mot@example.test")).toBeTruthy();
    expect(within(dialog).getByText(/Có 1 tài khoản đang có gói còn hạn/u)).toBeTruthy();
    const confirmButton = within(dialog).getByRole("button", { name: "Xác nhận xóa 2 tài khoản" }) as HTMLButtonElement;
    expect(confirmButton.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText("Gõ XOA để xác nhận xóa hàng loạt"), { target: { value: "xóa" } });
    expect(confirmButton.disabled).toBe(false);
    fireEvent.click(confirmButton);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/admin/accounts/bulk-delete", expect.objectContaining({ method: "POST" })));
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({ userIds: [first.id, second.id], confirmation: "xóa", confirmCount: 2 });
    expect(await within(bar).findByText("Đã chuyển 1 tài khoản vào hàng chờ xóa · Bỏ qua 1")).toBeTruthy();
    expect(within(bar).getByText("hai@example.test: Đã nằm trong hàng chờ xóa")).toBeTruthy();
    expect(screen.getAllByText(/Chờ xóa · còn/u).length).toBeGreaterThan(0);
  });

  it("hides bulk selection from a reviewer", () => {
    render(<AdminAccountsPage accounts={[account]} />);
    expect(screen.queryByRole("checkbox", { name: "Chọn tất cả tài khoản trên trang" })).toBeNull();
  });

  it("updates plan and lock state through guarded PATCH requests", async () => {
    const pro = { ...account, plan: "pro" as const };
    const locked = { ...pro, accountStatus: "locked" as const };
    const fetchMock = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(mockJsonResponse({ account }))
      .mockResolvedValueOnce(mockJsonResponse({ account: pro }))
      .mockResolvedValueOnce(mockJsonResponse({ account: locked }));
    render(<AdminAccountsPage accounts={[account]} canManagePlatform />);

    fireEvent.click(screen.getByRole("button", { name: "Xem hồ sơ: Cô Giáo Viên" }));
    await waitFor(() => expect(fetchMock).toHaveBeenNthCalledWith(1, `/api/admin/accounts/${account.id}`, expect.objectContaining({ cache: "no-store" })));
    fireEvent.change(screen.getByLabelText("Gói thuê bao"), { target: { value: "pro" } });
    fireEvent.change(screen.getByLabelText("Ngày hết hạn"), { target: { value: "2026-12-31" } });
    fireEvent.click(screen.getByRole("button", { name: "Cập nhật gói" }));
    await waitFor(() => expect(fetchMock).toHaveBeenNthCalledWith(2, `/api/admin/accounts/${account.id}`, expect.objectContaining({ method: "PATCH" })));
    expect((await screen.findAllByText("Pro")).length).toBeGreaterThan(1);

    fireEvent.click(screen.getByRole("button", { name: "Khóa đăng nhập" }));
    await waitFor(() => expect(fetchMock).toHaveBeenNthCalledWith(3, `/api/admin/accounts/${account.id}`, expect.objectContaining({ method: "PATCH" })));
    expect(await screen.findByText("Đã khóa đăng nhập")).toBeTruthy();
  });

  it("requires matching email before permanent deletion and retains the row after an API error", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(mockJsonResponse({ error: "dependency_conflict" }, 409));
    render(<AdminAccountsPage accounts={[account]} canManagePlatform />);

    fireEvent.click(screen.getByRole("button", { name: "Xem hồ sơ: Cô Giáo Viên" }));
    fireEvent.click(screen.getByRole("button", { name: "Xóa vĩnh viễn" }));
    const deleteButton = screen.getByRole("button", { name: "Xác nhận xóa vĩnh viễn" }) as HTMLButtonElement;
    expect(deleteButton.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Nhập email để xác nhận"), { target: { value: "sai@example.test" } });
    expect(deleteButton.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Nhập email để xác nhận"), { target: { value: account.email } });
    expect(deleteButton.disabled).toBe(false);
    fireEvent.click(deleteButton);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      `/api/admin/accounts/${account.id}`,
      expect.objectContaining({ method: "DELETE" }),
    ));
    expect((await screen.findByRole("alert")).textContent).toMatch(/chưa thể xóa/i);
    expect(screen.getAllByText("teacher@example.test").length).toBeGreaterThan(0);
  });

  it("lets a reviewer create and copy a new code while keeping management actions hidden", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const generated = "1GV-PRO-REVIEWER123456789";
    vi.spyOn(globalThis, "fetch").mockResolvedValue(mockJsonResponse({ code: generated, codeHash: "b".repeat(64), plan: "pro", durationDays: 30, createdAt: "2026-09-03T00:00:00Z" }, 201));
    render(<AdminAccountsPage accounts={[account]} activationCodes={[activationCode]} canIssueActivationCodes />);

    expect(screen.getAllByText(account.email).length).toBeGreaterThan(0);
    expect(screen.getAllByText(activationCode.codeLabel).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: `Xem hồ sơ: ${account.fullName}` })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Tạo tài khoản" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Tạo mã kích hoạt/ }));
    fireEvent.click(screen.getByRole("button", { name: "Tạo mã" }));
    expect(await screen.findByText(generated)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Sao chép mã kích hoạt" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(generated));
    expect(screen.queryByRole("button", { name: `Sửa tài khoản: ${account.fullName}` })).toBeNull();
    expect(screen.queryByRole("button", { name: `Xóa tài khoản: ${account.fullName}` })).toBeNull();
    expect(screen.queryByRole("button", { name: `Sửa mã: ${activationCode.codeLabel}` })).toBeNull();
    expect(screen.queryByRole("button", { name: `Xóa\/thu hồi mã: ${activationCode.codeLabel}` })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: `Xem hồ sơ: ${account.fullName}` }));
    expect(screen.getByRole("dialog", { name: /chi tiết tài khoản/i })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Sửa thông tin" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Khóa đăng nhập" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Xóa vĩnh viễn" })).toBeNull();
  });
});
