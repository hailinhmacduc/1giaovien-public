"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { LucideIcon } from "./ui/icons.js";
import React, { useEffect, useState } from "react";
import {
  LayoutDashboard,
  PlusCircle,
  FolderOpen,
  Presentation,
  ClipboardList,
  FileSpreadsheet,
  Gift,
  Library,
  Settings,
  Star,
  GraduationCap,
  CalendarCheck,
  ListChecks,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
} from "./ui/icons.js";
import { DEMO_VIEW_BY_ROUTE, DEMO_VIEW_EVENT, isDemoView, type DemoView } from "../lib/teaching-tools/demo-views.js";
import { storeHref } from "../lib/store/urls.js";
import { NavigationLink } from "./navigation-link.js";
import { DongSonDrum } from "./ui/culture.js";
import { WorkspaceSwitcher } from "./preschool/workspace-switcher.js";
import type { TeachingWorkspace } from "../lib/preschool/workspace.js";

interface NavItem {
  label: string;
  href: string;
  icon: LucideIcon;
  /** When true the item is a not-yet-built placeholder shown as disabled. */
  comingSoon?: boolean;
  /** Small, visible navigation status such as a newly released area. */
  badge?: string;
  /**
   * Đường dẫn con vẫn thuộc mục này dù không nằm dưới `href`.
   *
   * Dùng cho mục gộp: "Kiểm tra & phiếu học" trỏ tới màn chọn, nhưng khi giáo
   * viên đang ở `/toolkit/quizzes` hay `/toolkit/worksheets` thì mục đó vẫn phải
   * sáng — nếu không sẽ không mục nào sáng và người dùng mất phương hướng.
   */
  matchPrefixes?: string[];
  /**
   * Ở bản demo, liên kết sidebar không điều hướng mà đổi "view" theo
   * `DEMO_VIEW_BY_ROUTE`, tra bằng chính `href`. Mục gộp trỏ tới màn chọn —
   * một đường dẫn không có view — nên phải khai đường dẫn nào đại diện cho nó,
   * nếu không liên kết đó thành liên kết chết trong bản demo.
   */
  demoViewHref?: string;
}

export const NAV_ITEMS: NavItem[] = [
  { label: "Tổng quan", href: "/dashboard", icon: LayoutDashboard },
  { label: "Tạo giáo án mới", href: "/lessons/new", icon: PlusCircle },
  { label: "Kho giáo án", href: "/lessons", icon: FolderOpen },
  { label: "Slide bài giảng", href: "/toolkit/slides", icon: Presentation },
  // Một mục cho cả đề kiểm tra lẫn phiếu học tập: với giáo viên đây đều là việc
  // ra bài cho học sinh làm. Bấm vào ra màn chọn, hai đường dẫn cũ giữ nguyên
  // nên mọi liên kết sâu đang có vẫn chạy.
  {
    label: "Kiểm tra & phiếu học",
    href: "/toolkit/assessments",
    icon: ClipboardList,
    matchPrefixes: ["/toolkit/quizzes", "/toolkit/worksheets"],
    demoViewHref: "/toolkit/quizzes",
  },
  { label: "Kho học liệu", href: "/materials", icon: Library },
  { label: "Thời khoá biểu", href: "/thoi-khoa-bieu", icon: CalendarCheck },
  { label: "Việc cần làm", href: "/viec-can-lam", icon: ListChecks, badge: "MỚI" },
  { label: "Sổ chủ nhiệm", href: "/so-chu-nhiem", icon: GraduationCap },
  { label: "Kho tiện ích & dịch vụ", href: "/store", icon: Gift, badge: "MỚI" },
  { label: "Cài đặt", href: "/settings", icon: Settings },
];

/**
 * The single nav href that owns `pathname` — the LONGEST item href the
 * current route sits under.
 *
 * Plain prefix matching is not enough: `/lessons/new` sits under both
 * "Tạo giáo án mới" (`/lessons/new`) and "Kho giáo án" (`/lessons`), which
 * lit up two items at once. The more specific href wins, so exactly one
 * item is ever marked active.
 */
export const PRESCHOOL_NAV_ITEMS: NavItem[] = [
  { label: "Tổng quan", href: "/preschool", icon: LayoutDashboard },
  { label: "Kế hoạch & Giáo án", href: "/preschool/plans", icon: FolderOpen },
  { label: "Hoạt động & Trò chơi", href: "/preschool/activities", icon: Star },
  { label: "Học liệu trực quan", href: "/preschool/visuals", icon: Presentation },
  { label: "Học liệu in", href: "/preschool/printables", icon: FileSpreadsheet },
  { label: "Lớp của tôi", href: "/preschool/classes", icon: GraduationCap },
  { label: "Lịch hoạt động", href: "/preschool/calendar", icon: CalendarCheck },
  { label: "Cài đặt", href: "/settings", icon: Settings },
];

export function activeNavHref(pathname: string | null | undefined, items: NavItem[] = NAV_ITEMS): string | null {
  if (!pathname) return null;
  let best: string | null = null;
  // Độ dài của đường dẫn ĐÃ KHỚP, không phải của `href` được trả về: mục gộp
  // khớp qua `matchPrefixes`, nên so độ dài `href` sẽ chọn nhầm mục ngắn hơn.
  let bestMatchLength = -1;
  for (const item of items) {
    if (item.comingSoon) continue;
    for (const candidate of [item.href, ...(item.matchPrefixes ?? [])]) {
      const matches = pathname === candidate || pathname.startsWith(`${candidate}/`);
      if (matches && candidate.length > bestMatchLength) {
        best = item.href;
        bestMatchLength = candidate.length;
      }
    }
  }
  return best;
}

const REFERRAL_OPEN_KEY = "sd-sidebar-referral-open";

export function Sidebar({ demoMode = false, subscriptionPlan = "pro", subscriptionHasAccess = true, subscriptionExpiresAt = null, subscriptionQuotas = [], referralCode = null, onNavigate, workspace = "general", teachingLevels = [], userName = "", collapsed = false, onToggleCollapsed }: { demoMode?: boolean; subscriptionPlan?: string; subscriptionHasAccess?: boolean; subscriptionExpiresAt?: string | null; subscriptionQuotas?: Array<{ meterKey: string; limit: number; used: number; remaining: number; scope?: string }>; referralCode?: string | null; onNavigate?: () => void; workspace?: TeachingWorkspace; teachingLevels?: string[]; userName?: string; collapsed?: boolean; onToggleCollapsed?: () => void }) {
  const pathname = usePathname();
  const navItems = workspace === "preschool" ? PRESCHOOL_NAV_ITEMS : NAV_ITEMS;
  const currentNavHref = activeNavHref(pathname, navItems);
  const [demoView, setDemoView] = useState<DemoView | null>(null);
  const [referralNotice, setReferralNotice] = useState<"copied" | "error" | null>(null);
  // Đóng khi render ở máy chủ; mở lại theo lựa chọn đã nhớ sau khi hydrate để không lệch markup.
  const [referralOpen, setReferralOpen] = useState(false);
  useEffect(() => {
    try {
      if (window.localStorage.getItem(REFERRAL_OPEN_KEY) === "1") setReferralOpen(true);
    } catch {
      // Chế độ riêng tư / chặn lưu trữ: cứ để thu gọn.
    }
  }, []);
  function toggleReferral() {
    setReferralOpen((open) => {
      try {
        window.localStorage.setItem(REFERRAL_OPEN_KEY, open ? "0" : "1");
      } catch {
        // Không lưu được thì chỉ mất phần nhớ trạng thái.
      }
      return !open;
    });
  }
  const planLabel = subscriptionPlan === "TEAM" || subscriptionPlan === "max" ? "Team" : subscriptionPlan === "PRO" || subscriptionPlan === "pro" ? "Pro" : subscriptionPlan === "STANDARD" || subscriptionPlan === "medium" ? "Standard" : subscriptionPlan === "LITE" || subscriptionPlan === "lite" ? "Lite" : "Chưa kích hoạt";
  const displayReferralCode = referralCode ?? (demoMode ? "1GV-DEMO" : null);

  function handleNavigationClick(event: React.MouseEvent<HTMLAnchorElement>, nextDemoView?: DemoView) {
    const anchor = event.currentTarget;
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey
      || (anchor.target && anchor.target.toLowerCase() !== "_self") || anchor.hasAttribute("download")
      || new URL(anchor.href, window.location.href).origin !== window.location.origin) return;
    if (nextDemoView) window.dispatchEvent(new CustomEvent<DemoView>(DEMO_VIEW_EVENT, { detail: nextDemoView }));
    onNavigate?.();
  }

  async function invite() {
    if (!displayReferralCode) return;
    try {
      await navigator.clipboard.writeText(displayReferralCode);
      setReferralNotice("copied");
    } catch {
      setReferralNotice("error");
    }
  }

  useEffect(() => {
    if (!demoMode) return;
    const syncDemoView = () => {
      const view = new URLSearchParams(window.location.search).get("view");
      setDemoView(isDemoView(view) ? view : "templates");
    };
    const handleDemoViewEvent = (event: Event) => {
      const view = (event as CustomEvent<DemoView>).detail;
      if (isDemoView(view)) setDemoView(view);
    };
    syncDemoView();
    window.addEventListener("popstate", syncDemoView);
    window.addEventListener(DEMO_VIEW_EVENT, handleDemoViewEvent);
    return () => {
      window.removeEventListener("popstate", syncDemoView);
      window.removeEventListener(DEMO_VIEW_EVENT, handleDemoViewEvent);
    };
  }, [demoMode]);

  return (
    <nav
      aria-label="Điều hướng chính"
      className="flex h-full w-full flex-col overflow-hidden border-r border-soft bg-canvas-50"
    >
      {/* Logo + nút thu gọn. Thu gọn chỉ áp dụng từ `lg` trở lên: dưới đó
          sidebar là ngăn kéo đóng/mở riêng nên luôn hiện đủ nhãn. */}
      <div className={`flex items-center justify-between gap-2 px-5 py-5 ${collapsed ? "lg:justify-center lg:px-0" : ""}`}>
        <Image
          src="/logo-1giaovien.png"
          alt="1giaovien"
          width={1122}
          height={325}
          priority
          className={`h-8 w-auto ${collapsed ? "lg:hidden" : ""}`}
        />
        {onToggleCollapsed ? (
          <button
            type="button"
            onClick={onToggleCollapsed}
            aria-label={collapsed ? "Mở rộng thanh bên" : "Thu gọn thanh bên"}
            title={collapsed ? "Mở rộng thanh bên" : "Thu gọn thanh bên"}
            className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-soft text-ink-600 transition hover:bg-ink-100 hover:text-ink-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 lg:flex"
          >
            {collapsed ? <ChevronRight className="h-4 w-4" aria-hidden="true" /> : <ChevronLeft className="h-4 w-4" aria-hidden="true" />}
          </button>
        ) : null}
      </div>

      {/* Nav items */}
      {teachingLevels.includes("preschool") ? <div className={collapsed ? "lg:hidden" : ""}><WorkspaceSwitcher workspace={workspace} levels={teachingLevels} userName={userName} onNavigate={onNavigate} /></div> : null}
      <ul className="flex flex-1 flex-col gap-1 overflow-y-auto px-3 pb-4">
        {navItems.map((item) => {
          const Icon = item.icon;

          if (item.comingSoon) {
            // Non-interactive span (not keyboard focusable). Disabled state is
            // conveyed by muted color + not-allowed cursor + the "Sắp có" pill,
            // never by color alone.
            return (
              <li key={item.label}>
                <span
                  aria-disabled="true"
                  className="flex cursor-not-allowed items-center gap-3 rounded-lg px-3 py-2.5 text-[15px] font-medium text-ink-500"
                >
                  <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                  <span className="flex-1 truncate">{item.label}</span>
                  <span className="rounded-full bg-canvas-200 px-2 py-0.5 text-[11px] font-medium text-ink-500">
                    Sắp có
                  </span>
                </span>
              </li>
            );
          }

          const baseHref = item.href === "/store" ? storeHref("/") : item.href;
          const demoRoute = item.demoViewHref ?? baseHref;
          const demoTarget = demoMode ? DEMO_VIEW_BY_ROUTE[demoRoute as keyof typeof DEMO_VIEW_BY_ROUTE] : undefined;
          const href = demoTarget ? `/demo?view=${demoTarget.id}` : baseHref;
          const active = demoTarget && pathname === "/demo"
            ? demoView === demoTarget.id
            : item.href === currentNavHref;
          // Nhãn lúc nghỉ dùng `ink-700` chứ không phải `ink-500`: trên nền
          // trắng, #8a91a3 chỉ đạt ~3:1 nên cả hàng menu trông mờ và xám như bị
          // vô hiệu hoá. Hover cũng là xám trung tính — nền kem cũ
          // (`canvas-100`) đọc ra như một trạng thái "đang chọn" thứ hai, tranh
          // chấp với mục active thật màu xanh.
          return (
            <li key={href}>
              <NavigationLink
                href={href}
                active={active}
                onClick={(event) => handleNavigationClick(event, demoTarget?.id)}
                aria-current={active ? "page" : undefined}
                title={collapsed ? item.label : undefined}
                className={`relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-[15px] font-medium transition ${collapsed ? "lg:justify-center lg:px-0" : ""}focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
                  active
                    ? "bg-brand-50 font-semibold text-brand-700 before:absolute before:left-0 before:top-1/2 before:h-7 before:w-1 before:-translate-y-1/2 before:rounded-r-full before:bg-brand-600"
                    : "text-ink-700 hover:bg-ink-100 hover:text-ink-900"
                }`}
              >
                <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                <span className={`flex-1 truncate ${collapsed ? "lg:sr-only" : ""}`}>{item.label}</span>
                {item.badge && collapsed ? (
                  <span aria-hidden="true" className="absolute right-2 top-2 hidden h-2 w-2 rounded-full bg-gold-500 lg:block" />
                ) : null}
                {item.badge ? (
                  <span className={`rounded-full bg-gold-300 px-2 py-0.5 text-[11px] font-bold tracking-wide text-gold-900 ${collapsed ? "lg:hidden" : ""}`} aria-label={item.badge === "MỚI" ? "Mới" : item.badge}>
                    {item.badge}
                  </span>
                ) : null}
              </NavigationLink>
            </li>
          );
        })}
      </ul>

      {/* Bottom account cards */}
      <div className={`relative mx-3 flex flex-col gap-3 border-t border-soft px-0 pb-4 pt-4 ${collapsed ? "lg:hidden" : ""}`}>
        {/* Faint drum watermark anchored to the sidebar's lower-left */}
        <DongSonDrum
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-8 -left-10 -z-0 h-40 w-40 text-[rgba(201,133,39,0.10)]"
        />

        <div className="relative overflow-hidden rounded-2xl border border-gold bg-gold-200 p-4 shadow-card">
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -right-6 -top-8 h-24 w-24 rounded-full bg-gold-gradient opacity-15"
          />
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-gold-gradient text-[13px] shadow-sm">
              <Star className="h-4 w-4 text-white" aria-hidden="true" />
            </span>
            <span className="flex-1 text-sm font-semibold text-ink-900">Gói {planLabel}</span>
            <Link
              href={subscriptionHasAccess ? "/settings#license" : "/pricing"}
              onClick={(event) => handleNavigationClick(event)}
              className="rounded-full bg-gold-gradient px-2 py-0.5 text-[11px] font-bold text-[#5a3208] hover:brightness-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-500"
            >
              {subscriptionHasAccess ? "Quản lý" : "Kích hoạt"}
            </Link>
          </div>
          <p className="mt-3 text-xs font-medium text-gold-900">{subscriptionHasAccess ? `Ngày hết hạn gói ${planLabel}: ${formatSidebarDate(subscriptionExpiresAt)}` : "Chưa kích hoạt gói"}</p>
        </div>

        <div className="relative overflow-hidden rounded-2xl border border-soft bg-canvas-50 shadow-card">
          {/* Thu gọn mặc định: khung mời chiếm gần nửa chiều cao menu trên laptop. */}
          <button
            type="button"
            aria-expanded={referralOpen}
            aria-controls="sidebar-referral-panel"
            onClick={toggleReferral}
            className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left transition hover:bg-canvas-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500"
          >
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-50 text-brand-600">
              <Star className="h-4 w-4" aria-hidden="true" />
            </span>
            <span className="min-w-0 flex-1 text-[13px] font-semibold leading-tight text-ink-900">
              Mời bạn, nhận 1 tháng Pro
            </span>
            <ChevronDown className={`h-4 w-4 shrink-0 text-ink-500 transition-transform ${referralOpen ? "rotate-180" : ""}`} aria-hidden="true" />
          </button>
          {referralOpen ? (
            <div id="sidebar-referral-panel" className="border-t border-soft px-3 pb-3 pt-2 text-center">
              <p className="text-xs text-ink-700">Giới thiệu 1giaovien nhận ngay thêm 1 tháng sử dụng gói Pro miễn phí</p>
              <p className="mt-2 text-xs text-ink-500">Mã mời của bạn</p>
              <code className="mt-1 block truncate rounded-lg bg-canvas-100 px-2 py-1 text-xs font-semibold tracking-wide text-brand-700">{displayReferralCode ?? "Đang tạo mã mời…"}</code>
              <button
                type="button"
                onClick={() => void invite()}
                disabled={!displayReferralCode}
                className="mt-2.5 w-full rounded-lg bg-brand-500 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:cursor-not-allowed disabled:opacity-60"
              >
                Mời ngay
              </button>
              {referralNotice === "copied" ? <p role="status" className="mt-1.5 text-[11px] font-medium text-emerald-700">Đã sao chép mã mời</p> : null}
              {referralNotice === "error" ? <p role="alert" className="mt-1.5 text-[11px] font-medium text-red-700">Không thể sao chép mã mời</p> : null}
            </div>
          ) : null}
        </div>
      </div>
    </nav>
  );
}

function formatSidebarDate(timestamp: string | null): string {
  if (!timestamp) return "—";
  const date = new Date(timestamp);
  if (Number.isNaN(date.valueOf())) return "—";
  return new Intl.DateTimeFormat("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric" }).format(date);
}
