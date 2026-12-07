// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const routerPush = vi.fn();
const routerReplace = vi.fn();
const routerRefresh = vi.fn();
const testRouter = { push: routerPush, replace: routerReplace, refresh: routerRefresh };
const signInWithPassword = vi.fn();
const signUp = vi.fn();
const signInWithOAuth = vi.fn();
const resetPasswordForEmail = vi.fn();

vi.mock("next/image", () => ({
  default: ({ priority: _priority, fill: _fill, ...props }: React.ImgHTMLAttributes<HTMLImageElement> & { priority?: boolean; fill?: boolean }) => React.createElement("img", props),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => testRouter,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

vi.mock("../lib/supabase/client.js", () => ({
  createBrowserSupabase: () => ({
    auth: { signInWithPassword, signUp, signInWithOAuth, resetPasswordForEmail },
  }),
}));

import LoginPage from "../components/auth/login-page.js";
import { E2E_LOGIN_PASSWORD_INPUT_SELECTOR } from "../e2e/constants.js";
import ForgotPasswordPage from "../components/auth/forgot-password-page.js";
import PricingPage from "../components/pricing/pricing-page.js";
import { PRICING_CATALOG } from "../lib/billing/catalog.js";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

beforeEach(() => {
  window.sessionStorage.clear();
  signInWithPassword.mockResolvedValue({ error: null });
  signUp.mockResolvedValue({ error: null });
  signInWithOAuth.mockResolvedValue({ error: null });
  resetPasswordForEmail.mockResolvedValue({ error: null });
});

describe("LoginPage", () => {
  it("gives global setup one exact current-password input despite the visibility control", () => {
    render(<LoginPage />);

    const passwordAccessibleLabels = Array.from(document.querySelectorAll<HTMLElement>("[aria-label]"))
      .filter((element) => element.getAttribute("aria-label")?.toLocaleLowerCase("vi").includes("mật khẩu"));
    expect(passwordAccessibleLabels).toHaveLength(2);
    const passwordTargets = document.querySelectorAll<HTMLInputElement>(E2E_LOGIN_PASSWORD_INPUT_SELECTOR);
    expect(passwordTargets).toHaveLength(1);
    expect(passwordTargets[0]?.getAttribute("type")).toBe("password");
    expect(screen.getByRole("button", { name: "Hiện mật khẩu" })).toBeTruthy();
  });

  it("submits email sign-in and redirects to the dashboard", async () => {
    render(<LoginPage />);

    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "teacher@example.com" } });
    fireEvent.change(screen.getByLabelText("Mật khẩu"), { target: { value: "Passw0rd!" } });
    fireEvent.click(screen.getByRole("button", { name: "Đăng nhập" }));

    await waitFor(() => expect(signInWithPassword).toHaveBeenCalledWith({ email: "teacher@example.com", password: "Passw0rd!" }));
    expect(routerPush).toHaveBeenCalledWith("/dashboard");
  });

  it("starts Google OAuth from the primary CTA", async () => {
    render(<LoginPage />);

    fireEvent.click(screen.getByRole("button", { name: "Tiếp tục với Google" }));

    await waitFor(() => expect(signInWithOAuth).toHaveBeenCalledWith({
      provider: "google",
      options: { redirectTo: expect.stringContaining("/auth/callback") },
    }));
  });

  it("does not start two Google PKCE flows from a rapid double click", async () => {
    let releaseOAuth!: (value: { error: null }) => void;
    signInWithOAuth.mockImplementation(() => new Promise((resolve) => {
      releaseOAuth = resolve;
    }));

    render(<LoginPage />);
    const button = screen.getByRole("button", { name: "Tiếp tục với Google" });
    fireEvent.click(button);
    fireEvent.click(button);

    expect(signInWithOAuth).toHaveBeenCalledTimes(1);
    releaseOAuth({ error: null });
  });

  it("renders the Vietnamese visual direction and persisted motif assets", () => {
    render(<LoginPage />);

    expect(screen.getByRole("heading", { name: "Soạn dạy nhẹ nhàng hơn mỗi ngày" })).toBeTruthy();
    expect(screen.getByText("1 công cụ cho mọi công việc dạy học!")).toBeTruthy();
    const motifSources = Array.from(document.querySelectorAll("img")).map((image) => image.getAttribute("src"));
    expect(motifSources).toEqual(expect.arrayContaining([
      "/login-motifs/trong-dong.png",
      "/login-motifs/chim-lac-line.png",
      "/login-motifs/hoa-sen-may.png",
      "/login-illustration-vietnamese.png",
    ]));
  });

  it("explains when the Google provider is not enabled on the auth server", async () => {
    signInWithOAuth.mockResolvedValue({ error: new Error("Unsupported provider: provider is not enabled") });

    render(<LoginPage />);
    fireEvent.click(screen.getByRole("button", { name: "Tiếp tục với Google" }));

    expect((await screen.findByRole("alert")).textContent).toContain("Google chưa được bật trên máy chủ");
  });

  it("explains when Google consent is cancelled", async () => {
    window.history.replaceState({}, "", "/login?error=google_auth_cancelled");

    render(<LoginPage />);

    expect((await screen.findByRole("alert")).textContent).toContain("Đăng nhập Google đã bị hủy");
  });

  it("explains that an expired confirmation link must be requested again", async () => {
    window.history.replaceState({}, "", "/login#error=access_denied&error_code=otp_expired");

    render(<LoginPage />);

    expect((await screen.findByRole("alert")).textContent).toContain("Liên kết xác minh đã hết hạn hoặc đã được sử dụng");
    expect(window.location.hash).toBe("");
  });

  it("switches to the registration state and confirms the email flow", async () => {
    render(<LoginPage />);

    fireEvent.click(screen.getByRole("button", { name: "Đăng ký miễn phí" }));
    expect(screen.getByRole("heading", { name: "Tạo tài khoản miễn phí" })).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "new-teacher@example.com" } });
    fireEvent.change(screen.getByLabelText("Mật khẩu"), { target: { value: "Passw0rd!" } });
    fireEvent.click(screen.getByRole("button", { name: "Tạo tài khoản" }));

    await waitFor(() => expect(signUp).toHaveBeenCalledWith(expect.objectContaining({
      email: "new-teacher@example.com",
      password: "Passw0rd!",
      options: { emailRedirectTo: expect.stringContaining("/auth/confirm") },
    })));
    expect((await screen.findByRole("status")).textContent).toContain("Tài khoản đã được tạo");
  });

  it("redirects immediately when Auth returns a session for manual registration", async () => {
    signUp.mockResolvedValue({ error: null, data: { session: { access_token: "test-token" }, user: { id: "teacher-1" } } });

    render(<LoginPage />);
    fireEvent.click(screen.getByRole("button", { name: "Đăng ký miễn phí" }));
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "new-teacher@example.com" } });
    fireEvent.change(screen.getByLabelText("Mật khẩu"), { target: { value: "Passw0rd!" } });
    fireEvent.click(screen.getByRole("button", { name: "Tạo tài khoản" }));

    await waitFor(() => expect(routerPush).toHaveBeenCalledWith("/dashboard"));
    expect(screen.queryByText("Đã gửi email xác nhận")).toBeNull();
  });
});

describe("PricingPage", () => {
  it("keeps authenticated navigation inside the app instead of sending users to login", () => {
    render(<PricingPage />);

    expect(screen.getByRole("link", { name: "1giaovien - về bảng điều khiển" }).getAttribute("href")).toBe("/dashboard");
    expect(screen.getByRole("link", { name: "Tài khoản của tôi" }).getAttribute("href")).toBe("/settings");
  });

  it("allows the current prepaid plan to be renewed through checkout", async () => {
    const submit = vi.spyOn(HTMLFormElement.prototype, "submit").mockImplementation(() => undefined);
    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/billing/me") return { ok: true, json: async () => ({ subscription: { id: "sub-pro", plan: "PRO", status: "ACTIVE", billingCycle: "MONTHLY", currentPeriodEnd: "2026-09-30T00:00:00.000Z", scheduledPlan: null, scheduledChangeAt: null } }) };
      if (url === "/api/billing/change-plan") return { ok: true, json: async () => ({ requires_checkout: true, activation_timing: "NEXT_PERIOD", current_plan: "PRO", current_cycle: "MONTHLY", target_plan: "PRO", target_cycle: "MONTHLY" }) };
      if (url === "/api/billing/checkout") return { ok: true, json: async () => ({ orderId: "order-renew-pro", status: "PENDING", checkout: { url: "https://pay-sandbox.sepay.vn/v1/checkout/init", fields: { order_amount: "249000", order_invoice_number: "1GV_RENEW_PRO", signature: "signed" } } }) };
      throw new Error(`Unexpected request: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<PricingPage />);

    expect(await screen.findByText("Gói hiện tại của bạn")).toBeTruthy();
    const currentCard = document.querySelector('article[data-plan="PRO"]');
    expect(currentCard?.textContent).toContain("Gói hiện tại");
    const renewButton = Array.from(currentCard?.querySelectorAll("button") ?? []).find((button) => button.textContent === "Gia hạn Pro");
    expect(renewButton).toBeTruthy();
    fireEvent.click(renewButton!);

    await waitFor(() => expect(submit).toHaveBeenCalledOnce());
    expect(fetchMock).toHaveBeenCalledWith("/api/billing/change-plan", expect.objectContaining({
      body: JSON.stringify({ plan_key: "PRO", billing_cycle: "MONTHLY" }),
    }));
    expect(fetchMock).toHaveBeenCalledWith("/api/billing/checkout", expect.objectContaining({ method: "POST" }));
    submit.mockRestore();
  });

  it("shows confirmed payment in a modal before returning to the dashboard", async () => {
    window.history.replaceState({}, "", "/pricing?payment=success&order_id=00000000-0000-4000-8000-000000000009");
    let billingRequests = 0;
    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/billing/me") {
        billingRequests += 1;
        return { ok: true, json: async () => billingRequests === 1
          ? ({ subscription: null })
          : ({ subscription: { id: "sub-lite", plan: "LITE", status: "ACTIVE", billingCycle: "MONTHLY", currentPeriodEnd: "2026-10-05T11:35:23.000Z", scheduledPlan: null, scheduledChangeAt: null } }) };
      }
      if (url.endsWith("/status")) return { ok: true, json: async () => ({ status: "PAID", activation_at: "2026-09-05T11:35:23.000Z" }) };
      throw new Error(`Unexpected request: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<PricingPage />);

    const dialog = await screen.findByRole("dialog", { name: "Thanh toán thành công" });
    expect(dialog.textContent).toContain("Gói cước đã được kích hoạt");
    fireEvent.click(screen.getByRole("button", { name: "Vào Dashboard ngay" }));
    expect(routerReplace).toHaveBeenCalledWith("/dashboard?payment=success");
  });

  it("checks an authenticated upgrade before creating its checkout", async () => {
    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/billing/me") return { ok: true, json: async () => ({ subscription: { id: "sub-pro", plan: "PRO", status: "ACTIVE", billingCycle: "MONTHLY", currentPeriodEnd: "2026-09-30T00:00:00.000Z", scheduledPlan: null, scheduledChangeAt: null } }) };
      if (url === "/api/billing/change-plan") return { ok: true, json: async () => ({ requires_checkout: true, current_plan: "PRO", current_cycle: "MONTHLY", target_plan: "TEAM", target_cycle: "MONTHLY" }) };
      if (url === "/api/billing/checkout") return { ok: true, json: async () => ({ orderId: "order-team", status: "PENDING", checkout: null }) };
      throw new Error(`Unexpected request: ${url} ${init?.method ?? "GET"}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<PricingPage />);
    await screen.findByText("Gói hiện tại của bạn");
    fireEvent.click(screen.getByRole("button", { name: "Tạo Team" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/billing/change-plan", expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ plan_key: "TEAM", billing_cycle: "MONTHLY" }),
    })));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/billing/checkout", expect.objectContaining({ method: "POST" })));
  });

  it("keeps Lite and Standard locked during the sale without contacting the server", async () => {
    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/billing/me") return { ok: true, json: async () => ({ subscription: { id: "sub-pro", plan: "PRO", status: "ACTIVE", billingCycle: "MONTHLY", currentPeriodEnd: "2026-09-30T00:00:00.000Z", scheduledPlan: null, scheduledChangeAt: null } }) };
      throw new Error(`Unexpected request: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<PricingPage />);
    await screen.findByText("Gói hiện tại của bạn");
    for (const key of ["LITE", "STANDARD"]) {
      const card = document.querySelector(`article[data-plan="${key}"]`);
      expect(card?.textContent).toContain("Tạm ngưng bán");
      const button = card?.querySelector("button");
      expect(button?.textContent).toContain("Tạm khóa trong đợt ưu đãi");
      expect((button as HTMLButtonElement | null)?.disabled).toBe(true);
    }
    expect(screen.queryByRole("button", { name: "Bắt đầu với Lite" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Chọn Standard" })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalledWith("/api/billing/change-plan", expect.anything());
  });

  it("selects Pro instead of a paused plan for a current Lite subscriber", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ subscription: { id: "sub-lite", plan: "LITE", status: "ACTIVE", billingCycle: "MONTHLY", currentPeriodEnd: "2026-09-30T00:00:00.000Z", scheduledPlan: null, scheduledChangeAt: null } }) }));

    render(<PricingPage />);
    await screen.findByText("Gói hiện tại của bạn");
    expect(screen.getByText("Gói đang chọn").parentElement?.textContent).toContain("Pro");
  });

  it("shows the sale banner and the pre-sale list prices struck through", () => {
    render(<PricingPage />);

    expect(screen.getByRole("heading", { name: "Giảm đến 60% gói Pro và Team" })).toBeTruthy();
    expect(screen.getByText("Ưu đãi có thể kết thúc bất cứ lúc nào")).toBeTruthy();
    const pro = document.querySelector('article[data-plan="PRO"]');
    expect(pro?.textContent).toContain("249.000đ");
    expect(pro?.textContent).toContain("−60%");
    expect(pro?.textContent).toContain("99.000đ");
    const team = document.querySelector('article[data-plan="TEAM"]');
    expect(team?.textContent).toContain("499.000đ");
    expect(team?.textContent).toContain("199.000đ");
  });

  it("keeps the approved integer-VND catalog values", () => {
    expect(PRICING_CATALOG.map(({ key, monthlyPrice, annualPrice, seatLimit }) => ({ key, monthlyPrice, annualPrice, seatLimit }))).toEqual([
      { key: "LITE", monthlyPrice: 99_000, annualPrice: 950_000, seatLimit: 1 },
      { key: "STANDARD", monthlyPrice: 149_000, annualPrice: 1_430_000, seatLimit: 1 },
      { key: "PRO", monthlyPrice: 99_000, annualPrice: 950_000, seatLimit: 1 },
      { key: "TEAM", monthlyPrice: 199_000, annualPrice: 1_910_000, seatLimit: 3 },
    ]);
  });

  it("renders the approved Lite, Standard, Pro and Team catalog with Pro selected", () => {
    render(<PricingPage />);

    expect(screen.getByRole("heading", { name: "Chọn gói phù hợp với cách bạn dạy" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Lite" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Standard" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Pro" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Team" })).toBeTruthy();
    expect(screen.getByText("Được lựa chọn nhiều nhất")).toBeTruthy();
    expect(screen.getAllByText("249.000đ").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("Gói đang chọn").parentElement?.textContent).toContain("Pro");
  });

  it("starts the selected Team checkout directly from its plan card", async () => {
    const submit = vi.spyOn(HTMLFormElement.prototype, "submit").mockImplementation(() => undefined);
    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/billing/me") return { ok: true, json: async () => ({ subscription: null }) };
      if (url === "/api/billing/checkout") return {
        ok: true,
        json: async () => ({
          orderId: "00000000-0000-4000-8000-000000000002",
          status: "PENDING",
          quote: { final_amount: 199_000 },
          checkout: {
            url: "https://pay-sandbox.sepay.vn/v1/checkout/init",
            fields: { order_amount: "199000", order_invoice_number: "1GV_TEST_TEAM", signature: "signed-team" },
          },
        }),
      };
      throw new Error(`Unexpected request: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<PricingPage />);
    fireEvent.click(screen.getByRole("button", { name: "Tạo Team" }));

    await waitFor(() => expect(submit).toHaveBeenCalledOnce());
    const form = submit.mock.instances[0] as HTMLFormElement | undefined;
    expect(form?.action).toBe("https://pay-sandbox.sepay.vn/v1/checkout/init");
    expect(form?.querySelector<HTMLInputElement>("[name=order_amount]")?.value).toBe("199000");
    expect(fetchMock).toHaveBeenCalledWith("/api/billing/checkout", expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ plan_key: "TEAM", billing_cycle: "MONTHLY", promo_code: null }),
    }));
    submit.mockRestore();
  });

  it("switches to catalog annual prices without resetting the selected plan", () => {
    render(<PricingPage />);

    fireEvent.click(screen.getByRole("button", { name: "Theo năm" }));
    const pro = document.querySelector('article[data-plan="PRO"]');
    expect(pro?.textContent).toContain("2.390.000đ");
    expect(pro?.textContent).toContain("950.000đ");
    expect(pro?.textContent).toContain("Tiết kiệm khoảng 238.000đ");
    expect(document.querySelector('article[data-plan="TEAM"]')?.textContent).toContain("1.910.000đ");
    expect(screen.getByText("Gói đang chọn").parentElement?.textContent).toContain("Pro");
  });

  it("sends only the promo code to the quote endpoint and renders the server quote", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        currency: "VND",
        base_amount: 99000,
        discount_amount: 9900,
        tax_amount: 0,
        final_amount: 89100,
        promo: { code: "TEACHER10", valid: true },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<PricingPage />);
    fireEvent.change(screen.getByLabelText("Mã khuyến mãi"), { target: { value: " teacher10 " } });
    fireEvent.click(screen.getByRole("button", { name: "Áp dụng" }));

    await waitFor(() => expect(screen.getByText("89.100đ")).toBeTruthy());
    expect(fetchMock).toHaveBeenCalledWith("/api/billing/quote", expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ plan_key: "PRO", billing_cycle: "MONTHLY", promo_code: "TEACHER10" }),
    }));
    expect(screen.getByText("Giảm giá")).toBeTruthy();
  });

  it("accepts a referral code quote without treating it as a price discount", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        currency: "VND",
        base_amount: 99000,
        discount_amount: 0,
        tax_amount: 0,
        final_amount: 99000,
        promo: null,
        referral: { code: "1GV-ABC123", valid: true },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<PricingPage />);
    fireEvent.change(screen.getByLabelText("Mã khuyến mãi"), { target: { value: "1gv-abc123" } });
    fireEvent.click(screen.getByRole("button", { name: "Áp dụng" }));

    expect(await screen.findByText("Đã áp dụng mã mời 1GV-ABC123.")).toBeTruthy();
    expect(screen.queryByText("Giảm giá")).toBeNull();
    expect(fetchMock).toHaveBeenCalledWith("/api/billing/quote", expect.objectContaining({
      body: JSON.stringify({ plan_key: "PRO", billing_cycle: "MONTHLY", promo_code: "1GV-ABC123" }),
    }));
  });

  it("renders a human-readable promo error from the quote endpoint", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: false,
      json: async () => ({ error: { code: "PROMO_EXPIRED", message: "Mã đã hết hạn." } }),
    }));

    render(<PricingPage />);
    fireEvent.change(screen.getByLabelText("Mã khuyến mãi"), { target: { value: "OLD10" } });
    fireEvent.click(screen.getByRole("button", { name: "Áp dụng" }));

    expect((await screen.findByRole("alert")).textContent).toContain("Mã đã hết hạn.");
  });

  it("keeps checkout fail-closed until a server confirms payment", async () => {
    render(<PricingPage />);

    fireEvent.click(screen.getByRole("button", { name: "Tiếp tục thanh toán" }));
    expect((await screen.findByRole("status")).textContent).toContain("chỉ được kích hoạt sau khi máy chủ xác nhận");
  });

  it("submits the server-signed provider form without trusting client pricing", async () => {
    const submit = vi.spyOn(HTMLFormElement.prototype, "submit").mockImplementation(() => undefined);
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        orderId: "00000000-0000-4000-8000-000000000001",
        quote: { final_amount: 249000 },
        checkout: {
          url: "https://pay-sandbox.sepay.vn/v1/checkout/init",
          fields: { order_amount: "249000", order_invoice_number: "1GV_TEST_001", signature: "signed" },
        },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<PricingPage />);
    fireEvent.click(screen.getByRole("button", { name: "Tiếp tục thanh toán" }));

    await waitFor(() => expect(submit).toHaveBeenCalledOnce());
    const form = submit.mock.instances[0] as HTMLFormElement | undefined;
    expect(form?.action).toBe("https://pay-sandbox.sepay.vn/v1/checkout/init");
    expect(form?.querySelector<HTMLInputElement>("[name=order_amount]")?.value).toBe("249000");
    expect(fetchMock).toHaveBeenCalledWith("/api/billing/checkout", expect.objectContaining({ method: "POST" }));
    submit.mockRestore();
  });
});

describe("ForgotPasswordPage", () => {
  it("sends a password reset link to the entered email", async () => {
    render(<ForgotPasswordPage />);

    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "teacher@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Gửi link đặt lại mật khẩu" }));

    await waitFor(() => expect(resetPasswordForEmail).toHaveBeenCalledWith(
      "teacher@example.com",
      { redirectTo: expect.stringContaining("/auth/update-password") },
    ));
    expect((await screen.findByRole("status")).textContent).toContain("Đã gửi link đặt lại mật khẩu");
  });
});
