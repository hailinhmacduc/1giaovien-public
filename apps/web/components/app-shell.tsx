"use client";

import { Suspense, useEffect, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Sidebar } from "./sidebar.js";
import { Header } from "./header.js";
import { NavigationProgress } from "./navigation-progress.js";
import { PageTransition } from "./page-transition.js";
import { ChimLac, Crane, DongSonDrum, Lotus } from "./ui/culture.js";
import { LicenseGateModal } from "./auth/license-gate-modal.js";
import { FeedbackWidget } from "./feedback/feedback-widget.js";
import type { TeachingWorkspace } from "../lib/preschool/workspace.js";

/**
 * Authenticated app shell: fixed 240px (w-60) left sidebar + sticky top header,
 * scrollable main content area. Used by app/(app)/layout.tsx.
 *
 * On < lg the sidebar hides off-canvas and is opened via the header's menu
 * button (backdrop dismiss). Client component so it can own that toggle state.
 */
export function AppShell({
  children,
  userName,
  userEmail,
  userAvatarUrl = null,
  demoMode = false,
  needsProfileSetup = false,
  needsSubscription = false,
  subscriptionPlan = "pro",
  subscriptionHasAccess = true,
  subscriptionExpiresAt = null,
  subscriptionQuotas,
  referralCode = null,
  teachingLevels = [],
  defaultWorkspace = "general",
}: {
  children: ReactNode;
  userName: string;
  userEmail: string;
  userAvatarUrl?: string | null;
  demoMode?: boolean;
  needsProfileSetup?: boolean;
  needsSubscription?: boolean;
  subscriptionPlan?: string;
  subscriptionHasAccess?: boolean;
  subscriptionExpiresAt?: string | null;
  subscriptionQuotas?: Array<{ meterKey: string; limit: number; used: number; remaining: number; scope?: string }>;
  referralCode?: string | null;
  teachingLevels?: string[];
  defaultWorkspace?: TeachingWorkspace;
}) {
  const [navOpen, setNavOpen] = useState(false);
  // Thu gọn sidebar thành cột icon (chỉ desktop). Mặc định mở khi render ở máy
  // chủ; đọc lựa chọn đã nhớ sau khi hydrate để không lệch markup.
  const [navCollapsed, setNavCollapsed] = useState(false);
  useEffect(() => {
    try {
      if (window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "1") setNavCollapsed(true);
    } catch {
      // Chặn lưu trữ: cứ để mở.
    }
  }, []);
  function toggleNavCollapsed() {
    setNavCollapsed((collapsed) => {
      try {
        window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, collapsed ? "0" : "1");
      } catch {
        // Không lưu được thì chỉ mất phần nhớ trạng thái.
      }
      return !collapsed;
    });
  }
  const [liveSubscription, setLiveSubscription] = useState<SubscriptionView | null | undefined>(undefined);
  const [liveReferralCode, setLiveReferralCode] = useState<string | null>(null);
  const [subscriptionActivated, setSubscriptionActivated] = useState(false);
  const pathname = usePathname();
  const router = useRouter();
  const activeWorkspace = pathname?.startsWith("/preschool") ? "preschool" : pathname === "/settings" ? defaultWorkspace : "general";
  useEffect(() => { setNavOpen(false); }, [pathname]);
  useEffect(() => {
    if (demoMode) return;
    let disposed = false;
    let inFlight = false;
    let referralLoaded = false;
    const controller = new AbortController();
    const refreshSubscription = async () => {
      if (disposed || inFlight) return;
      inFlight = true;
      try {
        const response = await fetch(referralLoaded ? "/api/billing/me" : "/api/billing/me?includeReferral=1", { cache: "no-store", signal: controller.signal });
        if (!response.ok) return;
        const payload = await response.json() as { referralCode?: string | null; subscription?: { plan?: string; currentPeriodEnd?: string | null; quotas?: Array<{ meterKey: string; limit: number; used: number; remaining: number; resetAt?: string | null; scope?: string }> } | null };
        if (disposed) return;
        if (typeof payload.referralCode === "string") {
          setLiveReferralCode(payload.referralCode);
          referralLoaded = true;
        }
        const subscription = payload.subscription;
        setLiveSubscription(subscription ? {
          plan: subscription.plan ?? "",
          hasAccess: true,
          expiresAt: subscription.currentPeriodEnd ?? null,
          quotas: subscription.quotas ?? [],
        } : null);
      } catch {
        // Keep the server-rendered snapshot when the refresh is unavailable.
      } finally {
        inFlight = false;
      }
    };
    void refreshSubscription();
    const onFocus = () => void refreshSubscription();
    window.addEventListener("focus", onFocus);
    const interval = window.setInterval(refreshSubscription, 30_000);
    return () => {
      disposed = true;
      controller.abort();
      window.removeEventListener("focus", onFocus);
      window.clearInterval(interval);
    };
  }, [demoMode]);
  const redirectToProfileSetup = shouldRedirectToProfileSetup(pathname, needsProfileSetup);
  const initialSubscription = { plan: subscriptionPlan, hasAccess: subscriptionHasAccess, expiresAt: subscriptionExpiresAt, quotas: subscriptionQuotas ?? [] };
  const currentSubscription = resolveSubscriptionView(initialSubscription, liveSubscription);
  const showSubscriptionGate = shouldShowSubscriptionGate(pathname, needsProfileSetup, !currentSubscription.hasAccess, demoMode, subscriptionActivated);

  useEffect(() => {
    if (redirectToProfileSetup) router.replace("/settings?onboarding=1");
  }, [redirectToProfileSetup, router]);

  useEffect(() => {
    if (!needsSubscription) setSubscriptionActivated(false);
  }, [needsSubscription]);

  return (
    <div className={`app-shell min-h-screen overflow-x-hidden bg-canvas-100 ${activeWorkspace === "preschool" ? "preschool-shell" : ""}`}>
      {/* useSearchParams() inside NavigationProgress needs a Suspense boundary
          so statically-prerendered pages (e.g. /demo) don't fail the build. */}
      <Suspense fallback={null}>
        <NavigationProgress />
      </Suspense>
      {/* Mobile backdrop */}
      {navOpen ? (
        <button
          type="button"
          aria-label="Đóng điều hướng"
          onClick={() => setNavOpen(false)}
          className="fixed inset-0 z-30 bg-ink-900/40 lg:hidden"
        />
      ) : null}

      {/* Sidebar: fixed on desktop, off-canvas drawer on mobile */}
      <div
        className={`app-shell-sidebar fixed inset-y-0 left-0 z-40 w-60 transform transition-[transform,width] duration-200 lg:translate-x-0 ${navCollapsed ? "lg:w-[72px]" : ""} ${
          navOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <Sidebar demoMode={demoMode} subscriptionPlan={currentSubscription.plan} subscriptionHasAccess={currentSubscription.hasAccess} subscriptionExpiresAt={currentSubscription.expiresAt} subscriptionQuotas={currentSubscription.quotas} referralCode={liveReferralCode ?? referralCode} onNavigate={() => setNavOpen(false)} workspace={activeWorkspace} teachingLevels={teachingLevels} userName={userName} collapsed={navCollapsed} onToggleCollapsed={toggleNavCollapsed} />
      </div>

      <div className={`relative flex min-h-screen flex-col transition-[padding] duration-200 ${navCollapsed ? "lg:pl-[72px]" : "lg:pl-60"}`}>
        {/* Ambient Đông Sơn culture layer — the shared motif set (drum, lotus,
            crane, chim Lạc) sits faintly behind every feature page so the whole
            app carries it, not just the dashboard. The drum anchors the top
            corner, the lotus counterweights it below, and the two birds glide
            between them. Inset past the sidebar on desktop (`lg:left-60`) so no
            motif is spent behind it. Decorative, non-interactive, below content. */}
        <div aria-hidden="true" className={`pointer-events-none absolute inset-0 z-0 overflow-hidden ${navCollapsed ? "lg:left-[72px]" : "lg:left-60"} ${activeWorkspace === "preschool" ? "hidden" : ""}`}>
          <DongSonDrum className="absolute -right-28 top-4 h-96 w-96 text-[rgba(201,133,39,0.11)]" />
          <Lotus className="absolute -left-24 bottom-[-4rem] h-[22rem] w-auto text-[rgba(201,133,39,0.08)]" />
          <Crane className="absolute right-10 top-[26rem] hidden h-24 w-auto text-[rgba(224,166,66,0.16)] xl:block" />
          <ChimLac className="absolute left-[45%] bottom-24 hidden h-12 w-auto -scale-x-100 text-[rgba(224,166,66,0.16)] xl:block" />
        </div>
        <Header userName={userName} userEmail={userEmail} userAvatarUrl={userAvatarUrl} onToggleNav={() => setNavOpen(true)} notificationsEnabled={!demoMode} preschoolSearch={activeWorkspace === "preschool"} />
        <main className="relative z-10 flex-1 px-4 py-6 md:px-6">
          {redirectToProfileSetup ? <ProfileSetupRedirect /> : showSubscriptionGate ? <SubscriptionRequiredPlaceholder /> : <PageTransition scope="section">{children}</PageTransition>}
        </main>
      </div>
      {showSubscriptionGate ? <LicenseGateModal userEmail={userEmail} onActivated={() => {
        setSubscriptionActivated(true);
        router.refresh();
      }} /> : null}
      {/* Nút "Góp ý" neo góc dưới bên phải mọi trang trong app. Bản demo công
          khai không có phiên đăng nhập nên API góp ý sẽ trả 401, giấu luôn. */}
      {demoMode ? null : <FeedbackWidget />}
    </div>
  );
}

const SIDEBAR_COLLAPSED_KEY = "sd-sidebar-collapsed";

export type SubscriptionView = {
  plan: string;
  hasAccess: boolean;
  expiresAt: string | null;
  quotas: Array<{ meterKey: string; limit: number; used: number; remaining: number; resetAt?: string | null; scope?: string }>;
};

export function resolveSubscriptionView(initial: SubscriptionView, live: SubscriptionView | null | undefined): SubscriptionView {
  if (live) return live;
  if (live === null) return { plan: "", hasAccess: false, expiresAt: null, quotas: [] };
  return initial;
}

export function shouldRedirectToProfileSetup(pathname: string | null, needsProfileSetup: boolean): boolean {
  return needsProfileSetup && pathname !== "/settings";
}

export function shouldShowSubscriptionGate(
  pathname: string | null,
  needsProfileSetup: boolean,
  needsSubscription: boolean,
  demoMode: boolean,
  subscriptionActivated = false,
): boolean {
  return !demoMode && needsSubscription && !needsProfileSetup && !subscriptionActivated && !shouldRedirectToProfileSetup(pathname, needsProfileSetup);
}

function ProfileSetupRedirect() {
  return (
    <div className="mx-auto flex min-h-[50vh] w-full max-w-2xl items-center justify-center">
      <div className="rounded-2xl border border-brand-100 bg-brand-50 px-6 py-8 text-center shadow-sm">
        <p className="text-sm font-semibold text-brand-700">Chuẩn bị không gian của bạn</p>
        <p className="mt-2 text-sm leading-6 text-ink-600">Vui lòng hoàn tất hồ sơ trước khi bắt đầu soạn bài.</p>
      </div>
    </div>
  );
}

function SubscriptionRequiredPlaceholder() {
  return (
    <div className="mx-auto flex min-h-[50vh] w-full max-w-2xl items-center justify-center">
      <div className="rounded-2xl border border-gold-200 bg-gold-50 px-6 py-8 text-center shadow-sm">
        <p className="text-sm font-semibold text-gold-800">Không gian đang chờ kích hoạt</p>
        <p className="mt-2 text-sm leading-6 text-ink-600">Nhập mã kích hoạt hoặc chọn gói cước để tiếp tục.</p>
      </div>
    </div>
  );
}
