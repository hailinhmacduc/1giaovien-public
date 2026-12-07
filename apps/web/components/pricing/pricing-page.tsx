"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  BookOpen,
  Check,
  Clock,
  GraduationCap,
  HelpCircle,
  Lock,
  ShieldCheck,
  Sparkles,
  Star,
  Users,
  Zap,
  type LucideIcon,
} from "../ui/icons.js";
import {
  firstPurchasablePlan,
  getAnnualSaving,
  getListPrice,
  getPlan,
  getPrice,
  PRICING_CATALOG,
  RECOMMENDED_PLAN,
  toApiBillingCycle,
  type BillingCycle,
  type PlanKey,
  type PricingPlan,
} from "../../lib/billing/catalog.js";

type PromoStatus = "idle" | "validating" | "valid" | "invalid";

interface PromoQuote {
  code: string;
  discountAmount: number;
  finalAmount: number;
  referral: boolean;
}

interface ApiQuote {
  discount_amount?: unknown;
  final_amount?: unknown;
  promo?: { code?: unknown; valid?: unknown } | null;
  referral?: { code?: unknown; valid?: unknown } | null;
}

interface CheckoutResponse {
  orderId?: unknown;
  status?: unknown;
  checkoutUrl?: unknown;
  checkout?: { url?: unknown; fields?: unknown } | null;
  quote?: ApiQuote;
  error?: { code?: unknown; message?: unknown };
}

interface BillingSubscription {
  plan: PlanKey;
  status: string;
  billingCycle: "MONTHLY" | "ANNUAL";
  currentPeriodEnd: string | null;
  scheduledPlan: PlanKey | null;
  scheduledChangeAt: string | null;
}

interface ChangePlanResponse {
  requires_checkout?: unknown;
  scheduled?: unknown;
  unchanged?: unknown;
  change_at?: unknown;
  error?: { message?: unknown };
}

interface OrderStatusResponse {
  status?: unknown;
  activation_at?: unknown;
}

interface PaymentConfirmation {
  state: "processing" | "success" | "delayed";
  title: string;
  message: string;
}

const CHECKOUT_STORAGE_KEY = "1giaovien.pricing.checkout-selection";

const PLAN_RANK: Record<PlanKey, number> = { LITE: 1, STANDARD: 2, PRO: 3, TEAM: 4 };

const PLAN_ICONS: Record<PlanKey, LucideIcon> = {
  LITE: BookOpen,
  STANDARD: GraduationCap,
  PRO: Sparkles,
  TEAM: Users,
};

const PLAN_ICON_STYLES: Record<PlanKey, string> = {
  LITE: "bg-brand-50 text-brand-600",
  STANDARD: "bg-emerald-50 text-emerald-600",
  PRO: "bg-brand-50 text-brand-600",
  TEAM: "bg-violet-50 text-violet-600",
};

const PLAN_NOTE_STYLES: Record<PlanKey, string> = {
  LITE: "",
  STANDARD: "",
  PRO: "bg-brand-50 text-brand-700",
  TEAM: "bg-violet-50 text-violet-700",
};

function formatVnd(value: number): string {
  return `${new Intl.NumberFormat("vi-VN").format(Math.max(0, Math.round(value)))}đ`;
}

function parseQuote(body: ApiQuote, fallbackCode: string): PromoQuote | null {
  const discountAmount = Number(body.discount_amount);
  const finalAmount = Number(body.final_amount);
  if (!Number.isSafeInteger(discountAmount) || discountAmount < 0) return null;
  if (!Number.isSafeInteger(finalAmount) || finalAmount < 0) return null;
  const promoValid = body.promo?.valid === true;
  const referralValid = body.referral?.valid === true;
  if (promoValid === referralValid) return null;

  const source = referralValid ? body.referral : body.promo;
  const code = typeof source?.code === "string" && source.code.trim() ? source.code.trim().toUpperCase() : fallbackCode;
  if (referralValid && discountAmount !== 0) return null;
  return { code, discountAmount, finalAmount, referral: referralValid };
}

function promoErrorMessage(body: unknown): string {
  if (body && typeof body === "object" && "error" in body) {
    const error = (body as { error?: unknown }).error;
    if (error && typeof error === "object" && "message" in error && typeof (error as { message?: unknown }).message === "string") {
      return (error as { message: string }).message;
    }
  }
  return "Mã khuyến mãi không hợp lệ hoặc không áp dụng cho gói này.";
}

function parseProviderCheckout(value: CheckoutResponse["checkout"]): { url: string; fields: Record<string, string> } | null {
  if (!value || typeof value !== "object" || typeof value.url !== "string" || !value.url.trim() || !value.fields || typeof value.fields !== "object" || Array.isArray(value.fields)) return null;
  const fields: Record<string, string> = {};
  for (const [key, fieldValue] of Object.entries(value.fields)) {
    if (typeof fieldValue !== "string") return null;
    fields[key] = fieldValue;
  }
  return Object.keys(fields).length ? { url: value.url, fields } : null;
}

function submitProviderCheckout(checkout: { url: string; fields: Record<string, string> }): void {
  const form = document.createElement("form");
  form.method = "POST";
  form.action = checkout.url;
  form.style.display = "none";
  for (const [name, value] of Object.entries(checkout.fields)) {
    const input = document.createElement("input");
    input.type = "hidden";
    input.name = name;
    input.value = value;
    form.appendChild(input);
  }
  document.body.appendChild(form);
  form.submit();
}

function parseSubscription(body: unknown): BillingSubscription | null {
  if (!body || typeof body !== "object" || !("subscription" in body)) return null;
  const subscription = (body as { subscription?: unknown }).subscription;
  if (!subscription || typeof subscription !== "object") return null;
  const source = subscription as Record<string, unknown>;
  if (typeof source.plan !== "string" || !PRICING_CATALOG.some((plan) => plan.key === source.plan)) return null;
  if (source.billingCycle !== "MONTHLY" && source.billingCycle !== "ANNUAL") return null;
  return {
    plan: source.plan as PlanKey,
    status: typeof source.status === "string" ? source.status : "ACTIVE",
    billingCycle: source.billingCycle,
    currentPeriodEnd: typeof source.currentPeriodEnd === "string" ? source.currentPeriodEnd : null,
    scheduledPlan: typeof source.scheduledPlan === "string" && PRICING_CATALOG.some((plan) => plan.key === source.scheduledPlan) ? source.scheduledPlan as PlanKey : null,
    scheduledChangeAt: typeof source.scheduledChangeAt === "string" ? source.scheduledChangeAt : null,
  };
}

function formatCycle(cycle: BillingSubscription["billingCycle"]): string {
  return cycle === "ANNUAL" ? "theo năm" : "theo tháng";
}

function formatDate(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric" }).format(date);
}

export default function PricingPage() {
  const router = useRouter();
  const [billingCycle, setBillingCycle] = useState<BillingCycle>("monthly");
  const [selectedPlanKey, setSelectedPlanKey] = useState<PlanKey>(RECOMMENDED_PLAN);
  const [promoInput, setPromoInput] = useState("");
  const [promoStatus, setPromoStatus] = useState<PromoStatus>("idle");
  const [promoMessage, setPromoMessage] = useState<string | null>(null);
  const [promoQuote, setPromoQuote] = useState<PromoQuote | null>(null);
  const [isApplyingPromo, setIsApplyingPromo] = useState(false);
  const [isCheckingOut, setIsCheckingOut] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [currentSubscription, setCurrentSubscription] = useState<BillingSubscription | null>(null);
  const [paymentConfirmation, setPaymentConfirmation] = useState<PaymentConfirmation | null>(null);

  const selectedPlan = useMemo(() => getPlan(selectedPlanKey), [selectedPlanKey]);
  const SelectedPlanIcon = PLAN_ICONS[selectedPlan.key];
  const baseAmount = getPrice(selectedPlan, billingCycle);
  const finalAmount = promoQuote?.finalAmount ?? baseAmount;
  const selectedApiCycle = toApiBillingCycle(billingCycle);
  const isCurrentSelection = currentSubscription?.plan === selectedPlan.key && currentSubscription.billingCycle === selectedApiCycle;
  const requiresUpgradeCheckout = currentSubscription
    ? PLAN_RANK[selectedPlan.key] > PLAN_RANK[currentSubscription.plan]
      || (selectedPlan.key === currentSubscription.plan && currentSubscription.billingCycle === "MONTHLY" && selectedApiCycle === "ANNUAL")
    : false;
  const checkoutLabel = isCurrentSelection
    ? `Gia hạn ${selectedPlan.name}`
    : currentSubscription
      ? requiresUpgradeCheckout ? "Tiếp tục nâng cấp" : "Thanh toán chuyển gói"
      : "Tiếp tục thanh toán";

  useEffect(() => {
    let hasSavedSelection = false;
    try {
      const raw = window.sessionStorage.getItem(CHECKOUT_STORAGE_KEY);
      if (raw) {
        const saved = JSON.parse(raw) as { planKey?: unknown; billingCycle?: unknown; promoInput?: unknown };
        if (typeof saved.planKey === "string" && PRICING_CATALOG.some((plan) => plan.key === saved.planKey)) {
          setSelectedPlanKey(firstPurchasablePlan(saved.planKey as PlanKey));
          hasSavedSelection = true;
        }
        if (saved.billingCycle === "monthly" || saved.billingCycle === "annual") setBillingCycle(saved.billingCycle);
        if (typeof saved.promoInput === "string") setPromoInput(saved.promoInput);
      }
    } catch {
      // Storage can be unavailable in private browsing; pricing remains usable.
    }

    let cancelled = false;
    const loadSubscription = async () => {
      try {
        const response = await fetch("/api/billing/me", { cache: "no-store" });
        if (!response.ok) return;
        const subscription = parseSubscription(await response.json());
        if (!subscription || cancelled) return;
        setCurrentSubscription(subscription);
        if (!hasSavedSelection) {
          setSelectedPlanKey(firstPurchasablePlan(subscription.plan));
          setBillingCycle(subscription.billingCycle === "ANNUAL" ? "annual" : "monthly");
        }
      } catch {
        // Pricing remains public when there is no authenticated billing session.
      }
    };
    void loadSubscription();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const payment = params.get("payment");
    const orderId = params.get("order_id");
    if (!payment) return;
    if (payment === "cancel") {
      setNotice("Bạn đã hủy thanh toán. Chưa có quyền lợi nào được kích hoạt.");
      return;
    }
    if (payment !== "success" || !orderId) {
      setNotice("SePay chưa xác nhận được phiên thanh toán này. Vui lòng kiểm tra lại lịch sử đơn hàng.");
      return;
    }

    let cancelled = false;
    let redirectTimer: number | null = null;
    const pollOrder = async () => {
      setPaymentConfirmation({
        state: "processing",
        title: "Đang xác nhận thanh toán",
        message: "Đã quay lại từ SePay. Hệ thống đang xác nhận giao dịch và kích hoạt quyền lợi cho tài khoản của bạn.",
      });
      for (let attempt = 0; attempt < 40 && !cancelled; attempt += 1) {
        try {
          const response = await fetch(`/api/billing/orders/${encodeURIComponent(orderId)}/status`, { cache: "no-store" });
          const body = await response.json() as OrderStatusResponse;
          if (response.ok && body.status === "PAID") {
            const activationAt = typeof body.activation_at === "string" ? new Date(body.activation_at) : null;
            const startsLater = activationAt && !Number.isNaN(activationAt.valueOf()) && activationAt.valueOf() > Date.now() + 30_000;
            if (startsLater) {
              const formattedActivation = formatDate(activationAt.toISOString());
              try { window.sessionStorage.removeItem(CHECKOUT_STORAGE_KEY); } catch { /* Storage may be unavailable. */ }
              setPaymentConfirmation({
                state: "success",
                title: "Thanh toán thành công",
                message: `Giao dịch đã được ghi nhận. Gói mới sẽ tự động áp dụng${formattedActivation ? ` từ ngày ${formattedActivation}` : " sau khi kỳ hiện tại kết thúc"}.`,
              });
              redirectTimer = window.setTimeout(() => router.replace("/dashboard?payment=success"), 3_000);
              return;
            }

            const billingResponse = await fetch("/api/billing/me", { cache: "no-store" });
            const activeSubscription = billingResponse.ok ? parseSubscription(await billingResponse.json()) : null;
            if (activeSubscription) {
              try { window.sessionStorage.removeItem(CHECKOUT_STORAGE_KEY); } catch { /* Storage may be unavailable. */ }
              setCurrentSubscription(activeSubscription);
              setPaymentConfirmation({
                state: "success",
                title: "Thanh toán thành công",
                message: "Gói cước đã được kích hoạt cho tài khoản của bạn. Bạn sẽ được chuyển về Dashboard.",
              });
              redirectTimer = window.setTimeout(() => router.replace("/dashboard?payment=success"), 3_000);
              return;
            }
          }
        } catch {
          // The next attempt covers a transient callback/API delay.
        }
        await new Promise<void>((resolve) => window.setTimeout(resolve, 1_500));
      }
      if (!cancelled) {
        setPaymentConfirmation({
          state: "delayed",
          title: "Đang hoàn tất kích hoạt",
          message: "SePay đã chuyển về nhưng quyền lợi chưa sẵn sàng. Hệ thống chưa báo kích hoạt thành công; vui lòng thử kiểm tra lại.",
        });
      }
    };
    void pollOrder();
    return () => {
      cancelled = true;
      if (redirectTimer !== null) window.clearTimeout(redirectTimer);
    };
  }, [router]);

  function clearQuoteState() {
    setPromoQuote(null);
    setPromoStatus("idle");
    setPromoMessage(null);
    setNotice(null);
  }

  function selectPlan(planKey: PlanKey) {
    setSelectedPlanKey(planKey);
    clearQuoteState();
  }

  function selectCycle(cycle: BillingCycle) {
    setBillingCycle(cycle);
    clearQuoteState();
  }

  async function applyPromo() {
    const code = promoInput.trim().toUpperCase();
    if (!code) {
      setPromoStatus("invalid");
      setPromoMessage("Nhập mã khuyến mãi trước khi áp dụng.");
      setPromoQuote(null);
      return;
    }

    setIsApplyingPromo(true);
    setPromoStatus("validating");
    setPromoMessage(null);
    setPromoQuote(null);
    try {
      const response = await fetch("/api/billing/quote", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          plan_key: selectedPlan.key,
          billing_cycle: toApiBillingCycle(billingCycle),
          promo_code: code,
        }),
      });
      let body: unknown = null;
      try {
        body = await response.json();
      } catch {
        body = null;
      }

      if (!response.ok) {
        setPromoStatus("invalid");
        setPromoMessage(promoErrorMessage(body));
        return;
      }

      const quote = parseQuote((body ?? {}) as ApiQuote, code);
      if (!quote || quote.finalAmount > baseAmount) {
        setPromoStatus("invalid");
        setPromoMessage("Mã khuyến mãi không hợp lệ hoặc không áp dụng cho gói này.");
        return;
      }
      setPromoQuote(quote);
      setPromoStatus("valid");
      setPromoMessage(`Đã áp dụng ${quote.referral ? "mã mời" : "mã"} ${quote.code}.`);
    } catch {
      setPromoStatus("invalid");
      setPromoMessage("Không thể kiểm tra mã lúc này. Vui lòng thử lại sau.");
    } finally {
      setIsApplyingPromo(false);
    }
  }

  function removePromo() {
    setPromoInput("");
    setPromoQuote(null);
    setPromoStatus("idle");
    setPromoMessage(null);
  }

  async function createCheckout(planKey: PlanKey = selectedPlan.key) {
    try {
      window.sessionStorage.setItem(CHECKOUT_STORAGE_KEY, JSON.stringify({ planKey, billingCycle, promoInput }));
    } catch {
      // Continue with the request even when session storage is unavailable.
    }
    try {
      const idempotencyKey = typeof window !== "undefined" && "crypto" in window && typeof window.crypto.randomUUID === "function" ? window.crypto.randomUUID() : `pricing-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const response = await fetch("/api/billing/checkout", {
        method: "POST",
        headers: { "content-type": "application/json", "Idempotency-Key": idempotencyKey },
        body: JSON.stringify({ plan_key: planKey, billing_cycle: toApiBillingCycle(billingCycle), promo_code: promoInput.trim() || null }),
      });
      let body: CheckoutResponse = {};
      try { body = await response.json() as CheckoutResponse; } catch { /* handled by status below */ }
      if (!response.ok) {
        const message = body.error?.code === "BILLING_PROVIDER_NOT_CONFIGURED"
          ? "Thanh toán chưa được cấu hình trên máy chủ; chưa tạo đơn và chưa kích hoạt quyền lợi."
          : typeof body.error?.message === "string" ? body.error.message : response.status === 401 ? "Vui lòng đăng nhập để tiếp tục. Lựa chọn của bạn đã được lưu." : "Không thể tạo phiên thanh toán lúc này. Vui lòng thử lại sau.";
        setNotice(`Thanh toán chỉ được kích hoạt sau khi máy chủ xác nhận giao dịch thành công. ${message}`);
        return;
      }
      const providerCheckout = parseProviderCheckout(body.checkout);
      if (providerCheckout) {
        submitProviderCheckout(providerCheckout);
        return;
      }
      if (typeof body.checkoutUrl === "string" && body.checkoutUrl) {
        window.location.assign(body.checkoutUrl);
        return;
      }
      setNotice(`Đơn thanh toán ${typeof body.orderId === "string" ? body.orderId : "đã được tạo"} đang chờ máy chủ xác nhận. Không có quyền lợi nào được kích hoạt từ trình duyệt.`);
    } catch {
      setNotice("Thanh toán chỉ được kích hoạt sau khi máy chủ xác nhận giao dịch thành công.");
    }
  }

  async function continuePlanChange(planKey: PlanKey = selectedPlan.key) {
    const targetPlan = getPlan(planKey);
    if (targetPlan.salesPaused) {
      setNotice(`Gói ${targetPlan.name} đang tạm ngưng bán trong đợt ưu đãi. Vui lòng chọn gói Pro hoặc Team.`);
      return;
    }
    setIsCheckingOut(true);
    setNotice(null);
    try {
      if (currentSubscription) {
        const response = await fetch("/api/billing/change-plan", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ plan_key: planKey, billing_cycle: selectedApiCycle }),
        });
        let body: ChangePlanResponse = {};
        try { body = await response.json() as ChangePlanResponse; } catch { /* handled below */ }
        if (!response.ok) {
          const message = typeof body.error?.message === "string" ? body.error.message : "Không thể thay đổi gói lúc này. Vui lòng thử lại sau.";
          setNotice(message);
          return;
        }
        if (body.requires_checkout === true) {
          await createCheckout(planKey);
          return;
        }
        if (body.scheduled === true) {
          const changeAt = typeof body.change_at === "string" ? body.change_at : currentSubscription.currentPeriodEnd;
          setCurrentSubscription((current) => current ? { ...current, scheduledPlan: planKey, scheduledChangeAt: changeAt } : current);
          const formattedChangeAt = formatDate(changeAt);
          setNotice(`Gói ${targetPlan.name} sẽ được áp dụng${formattedChangeAt ? ` từ ngày ${formattedChangeAt}` : " khi chu kỳ hiện tại kết thúc"}. Bạn không bị thu thêm tiền hôm nay.`);
          return;
        }
        if (body.unchanged === true) {
          setNotice("Đây đã là gói và chu kỳ hiện tại của bạn.");
          return;
        }
        setNotice("Yêu cầu thay đổi gói chưa được máy chủ xác nhận. Vui lòng thử lại sau.");
        return;
      }
      await createCheckout(planKey);
    } finally {
      setIsCheckingOut(false);
    }
  }

  return (
    <main className="relative min-h-screen overflow-hidden bg-canvas-100 text-ink-900">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-0 overflow-hidden">
        <img src="/pricing/trong-dong-gold.webp" alt="" className="absolute -left-56 -top-56 h-[34rem] w-[34rem] object-contain opacity-[0.14] sm:-left-48 sm:-top-48 sm:h-[40rem] sm:w-[40rem]" />
        <img src="/pricing/hoa-sen-gold.webp" alt="" className="absolute -bottom-8 -right-44 h-[25rem] w-[25rem] rotate-[8deg] object-contain opacity-[0.12] sm:-bottom-4 sm:-right-28 sm:h-[30rem] sm:w-[30rem]" />
        <img src="/pricing/chim-lac-gold.webp" alt="" className="absolute -right-28 top-[7rem] h-[15rem] w-[15rem] rotate-[-8deg] object-contain opacity-[0.1] sm:-right-16 sm:top-[8rem] sm:h-[19rem] sm:w-[19rem]" />
        <img src="/pricing/chim-lac-vector-gold.webp" alt="" className="absolute bottom-[13rem] left-[-7rem] h-[10rem] w-[18rem] rotate-[-7deg] object-contain opacity-[0.09] sm:bottom-[11rem] sm:left-[-4rem] sm:h-[13rem] sm:w-[24rem]" />
      </div>

      <header className="relative z-10 border-b border-soft bg-canvas-50/90 backdrop-blur-sm">
        <div className="mx-auto flex h-[4.5rem] w-full max-w-[80rem] items-center justify-between gap-4 px-5 sm:px-8 lg:px-10">
          <Link href="/dashboard" aria-label="1giaovien - về bảng điều khiển" className="shrink-0 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">
            <Image src="/logo-1giaovien.png" alt="1giaovien" width={1122} height={325} priority className="h-9 w-auto sm:h-10" />
          </Link>
          <Link href="/settings" aria-label="Tài khoản của tôi" className="inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold text-ink-700 transition hover:bg-brand-50 hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">
            <Users className="h-5 w-5 text-brand-600" aria-hidden="true" />
            <span className="hidden sm:inline">Tài khoản của tôi</span>
            <span className="sm:hidden">Tài khoản</span>
          </Link>
        </div>
      </header>

      <div className="relative z-10 mx-auto w-full max-w-[80rem] px-5 pb-10 pt-9 sm:px-8 sm:pb-14 sm:pt-12 lg:px-10">
        <section className="mx-auto max-w-4xl text-center">
          <p className="mx-auto inline-flex items-center gap-2 rounded-full border border-brand-100 bg-brand-50 px-3 py-1 text-xs font-semibold text-brand-700">Gói cước</p>
          <h1 className="mt-4 font-display text-3xl font-bold tracking-[-0.04em] text-ink-900 sm:text-4xl lg:text-[2.7rem]">Chọn gói phù hợp với cách bạn dạy</h1>
          <p className="mx-auto mt-3 max-w-2xl text-sm leading-6 text-ink-500 sm:text-base">1giaovien ứng dụng AI giúp bạn soạn giáo án, tạo slide, đề kiểm tra, phiếu học tập<br className="hidden sm:block" /> và quản lý lớp học thông minh, nhanh hơn mỗi ngày.</p>

          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <div role="group" aria-label="Chu kỳ thanh toán" className="inline-flex rounded-xl border border-canvas-300 bg-canvas-50 p-1 shadow-card">
              <BillingButton active={billingCycle === "monthly"} onClick={() => selectCycle("monthly")}>Theo tháng</BillingButton>
              <BillingButton active={billingCycle === "annual"} onClick={() => selectCycle("annual")}>Theo năm</BillingButton>
            </div>
            <span className="inline-flex items-center rounded-full border border-emerald-100 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700">Tiết kiệm 20%</span>
          </div>
        </section>

        <SaleBanner />

        <div className="mx-auto mt-4 flex max-w-[42rem] items-center gap-3 rounded-xl border border-gold-300 bg-cream-50/90 px-4 py-2.5 text-sm text-ink-700 shadow-card sm:px-5">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-gold-500 text-gold-700"><Star className="h-4 w-4" aria-hidden="true" /></span>
          <p><span className="font-semibold">Pro</span> là lựa chọn tối ưu: đầy đủ tính năng, tiết kiệm thời gian và nâng cao chất lượng giảng dạy.</p>
        </div>

        {currentSubscription ? <section aria-label="Gói hiện tại của bạn" className="mx-auto mt-4 flex max-w-[42rem] items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50/90 px-4 py-3 text-sm text-emerald-900 shadow-card sm:px-5">
          <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700" aria-hidden="true" />
          <div><p className="font-semibold">Gói hiện tại của bạn</p><p className="mt-0.5">{getPlan(currentSubscription.plan).name} · {formatCycle(currentSubscription.billingCycle)}{formatDate(currentSubscription.currentPeriodEnd) ? ` · hiệu lực đến ${formatDate(currentSubscription.currentPeriodEnd)}` : ""}</p>{currentSubscription.scheduledPlan ? <p className="mt-1 text-xs">Đã lên lịch chuyển sang {getPlan(currentSubscription.scheduledPlan).name}{formatDate(currentSubscription.scheduledChangeAt) ? ` từ ${formatDate(currentSubscription.scheduledChangeAt)}` : " vào cuối kỳ"}.</p> : null}</div>
        </section> : null}

        <section aria-label="Các gói cước" className="mt-4 grid items-stretch gap-4 lg:grid-cols-2 xl:grid-cols-4">
          {PRICING_CATALOG.map((plan) => (
            <PricingCard key={plan.key} plan={plan} cycle={billingCycle} selected={plan.key === selectedPlan.key} current={plan.key === currentSubscription?.plan} currentSelection={plan.key === currentSubscription?.plan && currentSubscription.billingCycle === selectedApiCycle} busy={isCheckingOut} onAction={() => { selectPlan(plan.key); void continuePlanChange(plan.key); }} />
          ))}
        </section>

        <section aria-label="Tóm tắt thanh toán" className="mt-6 rounded-2xl border border-soft bg-canvas-50 p-4 shadow-soft sm:p-5 lg:flex lg:items-center lg:gap-5 lg:px-7">
          <div className="flex min-w-0 items-center gap-3 lg:w-[13rem] lg:shrink-0">
            <span className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl ${PLAN_ICON_STYLES[selectedPlan.key]}`}><SelectedPlanIcon className="h-7 w-7" aria-hidden="true" /></span>
            <div className="min-w-0"><p className="text-sm text-ink-500">Gói đang chọn</p><p className="mt-1 truncate text-xl font-bold text-ink-900">{selectedPlan.name}</p><span className="mt-1 inline-flex rounded-md bg-brand-50 px-2 py-0.5 text-[11px] font-semibold text-brand-700">{selectedPlan.key === "PRO" ? "Đầy đủ tính năng" : selectedPlan.key === "TEAM" ? "3 giáo viên" : selectedPlan.key === "STANDARD" ? "Demo nâng cao" : "Cơ bản"}</span></div>
          </div>

          <div className="my-4 h-px bg-canvas-200 lg:hidden" />

          <label className="flex min-w-0 flex-1 flex-col gap-2 text-sm font-medium text-ink-700 lg:w-[10.5rem] lg:shrink-0 lg:border-l lg:border-canvas-200 lg:pl-5">
            Chu kỳ thanh toán
            <select aria-label="Chu kỳ thanh toán" value={billingCycle} onChange={(event) => selectCycle(event.target.value as BillingCycle)} className="h-11 w-full max-w-[12rem] rounded-lg border border-canvas-300 bg-canvas-50 px-3 text-sm font-normal text-ink-900 outline-none transition focus:border-brand-500 focus:ring-2 focus:ring-brand-100">
              <option value="monthly">Theo tháng</option>
              <option value="annual">Theo năm</option>
            </select>
          </label>

          <div className="my-4 h-px bg-canvas-200 lg:hidden" />

          <div className="min-w-0 flex-1 lg:min-w-[15rem] lg:border-l lg:border-canvas-200 lg:pl-5">
            <label htmlFor="pricing-promo" className="text-sm font-medium text-ink-700">Mã khuyến mãi</label>
            <div className="mt-2 flex max-w-[20rem] gap-2">
              <input id="pricing-promo" aria-label="Mã khuyến mãi" value={promoInput} onChange={(event) => { setPromoInput(event.target.value); if (promoStatus !== "idle") clearQuoteState(); }} placeholder="Nhập mã giảm giá hoặc mã mời" className="h-11 min-w-0 flex-1 rounded-lg border border-canvas-300 bg-canvas-50 px-3 text-sm text-ink-900 outline-none placeholder:text-ink-500 focus:border-brand-500 focus:ring-2 focus:ring-brand-100" />
              {promoQuote ? <button type="button" onClick={removePromo} className="h-11 shrink-0 rounded-lg border border-brand-300 px-3 text-sm font-semibold text-brand-600 transition hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">Bỏ mã</button> : <button type="button" onClick={applyPromo} disabled={isApplyingPromo} className="h-11 shrink-0 rounded-lg border border-brand-300 px-3 text-sm font-semibold text-brand-600 transition hover:bg-brand-50 disabled:cursor-wait disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">{isApplyingPromo ? "Đang kiểm tra" : "Áp dụng"}</button>}
            </div>
            {promoMessage ? <p className={`mt-1.5 text-xs ${promoStatus === "valid" ? "text-emerald-700" : "text-red-700"}`} role={promoStatus === "valid" ? "status" : "alert"}>{promoMessage}</p> : null}
          </div>

          <div className="my-4 h-px bg-canvas-200 lg:hidden" />

          <div className="min-w-0 lg:ml-auto lg:w-[11rem] lg:shrink-0 lg:border-l lg:border-canvas-200 lg:pl-5"><p className="text-sm text-ink-500">Tạm tính</p>{promoQuote && !promoQuote.referral ? <div className="mt-1 flex items-center gap-2 text-sm text-ink-500"><span>Giảm giá</span><span className="line-through">{formatVnd(baseAmount)}</span><span className="text-emerald-700">−{formatVnd(promoQuote.discountAmount)}</span></div> : null}<p className="mt-1 text-2xl font-bold tracking-[-0.02em] text-ink-900">{formatVnd(finalAmount)}</p><p className="mt-1 text-xs text-ink-500">{billingCycle === "annual" ? "Thanh toán theo năm" : "Thanh toán theo tháng"} · Giá chưa bao gồm VAT</p></div>

          <button type="button" onClick={() => void continuePlanChange()} disabled={isCheckingOut || selectedPlan.salesPaused === true} aria-busy={isCheckingOut} className="mt-4 inline-flex h-12 w-full shrink-0 items-center justify-center gap-2 rounded-lg bg-brand-500 px-5 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-600 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-70 lg:mt-0 lg:w-auto lg:min-w-[14rem]">{isCheckingOut ? "Đang xử lý..." : checkoutLabel} <ArrowRight className="h-5 w-5" aria-hidden="true" /></button>
        </section>

        {notice ? <p role="status" className="mx-auto mt-4 max-w-2xl rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-center text-sm text-amber-800">{notice}</p> : null}

        <footer className="mt-7 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-sm text-ink-500">
          <span className="inline-flex items-center gap-2"><ShieldCheck className="h-5 w-5 text-brand-600" aria-hidden="true" /> Thanh toán an toàn</span>
          <span aria-hidden="true" className="text-canvas-300">|</span>
          <span className="inline-flex items-center gap-2"><Sparkles className="h-5 w-5 text-brand-600" aria-hidden="true" /> Hủy bất cứ lúc nào</span>
          <span aria-hidden="true" className="text-canvas-300">|</span>
          <a href="#pricing-faq" className="inline-flex items-center gap-2 font-semibold text-brand-600 hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"><HelpCircle className="h-5 w-5" aria-hidden="true" /> Câu hỏi thường gặp</a>
        </footer>
        <div id="pricing-faq" className="sr-only">Câu hỏi thường gặp về gói cước 1giaovien</div>
      </div>

      {paymentConfirmation ? <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/45 px-5 backdrop-blur-sm" role="presentation">
        <section role="dialog" aria-modal="true" aria-labelledby="payment-confirmation-title" className="w-full max-w-md rounded-2xl border border-soft bg-canvas-50 p-6 text-center shadow-soft sm:p-8">
          <span className={`mx-auto flex h-14 w-14 items-center justify-center rounded-full ${paymentConfirmation.state === "success" ? "bg-emerald-50 text-emerald-700" : paymentConfirmation.state === "delayed" ? "bg-amber-50 text-amber-700" : "bg-brand-50 text-brand-700"}`}>
            <ShieldCheck className="h-7 w-7" aria-hidden="true" />
          </span>
          <h2 id="payment-confirmation-title" className="mt-4 font-display text-2xl font-bold text-ink-900">{paymentConfirmation.title}</h2>
          <p className="mt-3 text-sm leading-6 text-ink-600">{paymentConfirmation.message}</p>
          {paymentConfirmation.state === "success" ? <button type="button" onClick={() => router.replace("/dashboard?payment=success")} className="mt-6 inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-brand-500 px-5 text-sm font-semibold text-white transition hover:bg-brand-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2">Vào Dashboard ngay <ArrowRight className="h-4 w-4" aria-hidden="true" /></button> : null}
          {paymentConfirmation.state === "delayed" ? <button type="button" onClick={() => window.location.reload()} className="mt-6 inline-flex h-11 w-full items-center justify-center rounded-lg border border-brand-300 px-5 text-sm font-semibold text-brand-700 transition hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">Kiểm tra lại</button> : null}
        </section>
      </div> : null}
    </main>
  );
}

function BillingButton({ active, children, onClick }: { active: boolean; children: React.ReactNode; onClick: () => void }) {
  return <button type="button" aria-pressed={active} onClick={onClick} className={`inline-flex h-10 items-center justify-center rounded-lg px-4 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${active ? "bg-brand-500 text-white shadow-sm" : "text-ink-700 hover:bg-brand-50 hover:text-brand-700"}`}>{children}</button>;
}

function PricingCard({ plan, cycle, selected, current, currentSelection, busy, onAction }: { plan: PricingPlan; cycle: BillingCycle; selected: boolean; current: boolean; currentSelection: boolean; busy: boolean; onAction: () => void }) {
  const Icon = PLAN_ICONS[plan.key];
  const displayPrice = getPrice(plan, cycle);
  const listPrice = getListPrice(plan, cycle);
  const paused = plan.salesPaused === true;
  return <article data-plan={plan.key} className={`relative flex min-h-[30rem] flex-col rounded-2xl border bg-canvas-50 p-5 shadow-card transition sm:p-6 ${selected ? "border-brand-500 ring-1 ring-brand-500 shadow-soft" : "border-soft hover:-translate-y-0.5 hover:border-brand-200"}`}>
    {paused && !current ? <span className="absolute right-4 top-4 inline-flex items-center gap-1.5 rounded-full border border-canvas-300 bg-canvas-100 px-3 py-1.5 text-xs font-semibold text-ink-500"><Lock className="h-3.5 w-3.5" aria-hidden="true" /> Tạm ngưng bán</span> : current ? <span className="absolute right-4 top-4 inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white"><ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" /> Gói hiện tại</span> : plan.key === RECOMMENDED_PLAN ? <span className="absolute right-4 top-4 inline-flex items-center gap-1.5 rounded-full bg-brand-500 px-3 py-1.5 text-xs font-semibold text-white"><Sparkles className="h-3.5 w-3.5" aria-hidden="true" /> Được lựa chọn nhiều nhất</span> : null}
    <span className={`flex h-12 w-12 items-center justify-center rounded-2xl ${PLAN_ICON_STYLES[plan.key]}`}><Icon className="h-6 w-6" aria-hidden="true" /></span>
    <h2 className="mt-5 font-display text-2xl font-bold text-ink-900">{plan.name}</h2>
    <p className="mt-1 min-h-10 text-sm leading-5 text-ink-500">{plan.description}</p>
    <div className="mt-3 border-b border-canvas-200 pb-4">
      {listPrice !== null ? <p className="flex items-center gap-2 text-sm text-ink-500"><span className="line-through decoration-[1.5px]">{formatVnd(listPrice)}</span><span className="rounded-md bg-red-50 px-1.5 py-0.5 text-[11px] font-bold text-red-600">−{Math.round((1 - displayPrice / listPrice) * 100)}%</span></p> : null}
      <p className="flex items-baseline gap-2"><span className={`text-2xl font-bold tracking-[-0.02em] sm:text-[1.72rem] ${paused ? "text-ink-500" : "text-brand-600"}`}>{formatVnd(displayPrice)}</span><span className="text-sm text-ink-500">/ {cycle === "annual" ? "năm" : "tháng"}</span></p>
    </div>
    {cycle === "annual" ? <p className="mt-2 text-xs text-emerald-700">Tiết kiệm khoảng {formatVnd(getAnnualSaving(plan))} / năm</p> : null}
    <ul className="mt-4 flex flex-col gap-2.5 text-sm leading-5 text-ink-700">{plan.features.map((feature) => <li key={feature} className="flex items-start gap-2.5"><Check className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" aria-hidden="true" /><span>{feature}</span></li>)}</ul>
    <div className="mt-auto pt-4">
      {paused ? <button type="button" disabled className="inline-flex h-11 w-full cursor-not-allowed items-center justify-center gap-2 rounded-lg border border-canvas-300 bg-canvas-100 px-4 text-sm font-semibold text-ink-500"><Lock className="h-4 w-4" aria-hidden="true" /> Tạm khóa trong đợt ưu đãi</button> : <button type="button" onClick={onAction} disabled={busy} aria-busy={busy} aria-pressed={selected} className={`inline-flex h-11 w-full items-center justify-center rounded-lg px-4 text-sm font-semibold transition active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed ${currentSelection ? "border border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100" : selected ? "bg-brand-500 text-white hover:bg-brand-600" : "border border-brand-300 bg-canvas-50 text-brand-600 hover:bg-brand-50"}`}>{busy ? "Đang xử lý..." : currentSelection ? `Gia hạn ${plan.name}` : plan.cta}</button>}
      {plan.note ? <p className={`mt-2 rounded-lg px-2.5 py-1.5 text-center text-[11px] leading-4 ${PLAN_NOTE_STYLES[plan.key]}`}>{plan.note}</p> : null}
    </div>
  </article>;
}

function SaleBanner() {
  return <section aria-label="Chương trình ưu đãi" className="relative mx-auto mt-6 grid max-w-[64rem] items-center gap-4 overflow-hidden rounded-2xl bg-gradient-to-r from-red-600 via-orange-500 to-amber-500 px-5 py-5 text-white shadow-soft sm:px-7 md:grid-cols-[1fr_auto]">
    <span aria-hidden="true" className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full border-[22px] border-white/10" />
    <div className="relative min-w-0">
      <p className="inline-flex items-center gap-1.5 rounded-full bg-white/20 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.06em]"><Zap className="h-3.5 w-3.5" aria-hidden="true" /> Ưu đãi đặc biệt</p>
      <h2 className="mt-2 font-display text-2xl font-bold leading-tight sm:text-[1.9rem]">Giảm đến 60% gói Pro và Team</h2>
      <p className="mt-1 max-w-[38rem] text-sm leading-6 text-white/95 sm:text-base">Mở khóa toàn bộ công cụ soạn giảng AI chỉ từ <strong>99.000đ/tháng</strong>.</p>
    </div>
    <p className="relative inline-flex items-center gap-2 justify-self-start rounded-xl bg-black/20 px-4 py-3 text-sm font-semibold md:justify-self-end"><Clock className="h-4 w-4 shrink-0" aria-hidden="true" /> Ưu đãi có thể kết thúc bất cứ lúc nào</p>
  </section>;
}
