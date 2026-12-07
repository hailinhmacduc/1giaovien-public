"use client";

import Link from "next/link";
import React from "react";
import { ArrowRight, LayoutDashboard, LayoutGrid, Menu, Search, Sparkles, UserRound } from "../ui/icons.js";
import { appHref, storeLoginHref } from "../../lib/store/urls.js";
import { useStorefrontAuth } from "./storefront-context.js";

const headerLink = "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-semibold text-white/90 transition hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70";

/**
 * Sticky storefront header. It lives outside the teacher app shell, so it only
 * links to features that exist and never claims a promotion the data does not
 * support. Search is a plain GET form so it works for guests with no client
 * state to hydrate.
 */
export function StorefrontHeader() {
  const { signedIn } = useStorefrontAuth();
  return (
    <header data-storefront-header className="sticky top-0 z-40 bg-gradient-to-r from-brand-900 to-brand-700 text-white shadow-card">
      <div className="mx-auto flex max-w-[1200px] flex-wrap items-center gap-3 px-4 py-3">
        <Link href="/store" className="inline-flex shrink-0 items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gold-400 text-base font-extrabold text-brand-800">1</span>
          <span className="font-display text-lg font-extrabold leading-none tracking-tight">
            1giaovien
            <span className="mt-0.5 block text-[10px] font-bold uppercase tracking-[0.16em] text-gold-300">Chợ tiện ích</span>
          </span>
        </Link>

        <a href="#store-categories" className={`${headerLink} hidden lg:inline-flex`}>
          <Menu className="h-4 w-4" aria-hidden="true" />Danh mục
        </a>

        <form action="/store" method="get" role="search" className="order-3 flex w-full min-w-0 flex-1 overflow-hidden rounded-lg bg-white lg:order-2 lg:w-auto">
          <label className="sr-only" htmlFor="storefront-search">Tìm sản phẩm trong Kho tiện ích</label>
          <Search className="ml-3 mt-3 h-5 w-5 shrink-0 text-ink-300" aria-hidden="true" />
          <input id="storefront-search" name="q" type="search" placeholder="Tìm trò chơi, slide, đề kiểm tra…" className="min-w-0 flex-1 bg-transparent px-3 py-2.5 text-sm text-ink-900 outline-none placeholder:text-ink-300" />
          <button type="submit" className="shrink-0 bg-gold-400 px-4 text-sm font-bold text-brand-800 transition hover:bg-gold-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-700">Tìm</button>
        </form>

        <nav aria-label="Tài khoản" className="order-2 ml-auto flex items-center gap-1 lg:order-3">
          <Link href={appHref("/dashboard")} className={headerLink}>
            <LayoutDashboard className="h-4 w-4" aria-hidden="true" /><span className="hidden sm:inline">Về 1giaovien</span>
          </Link>
          {signedIn
            ? <Link href={appHref("/dashboard")} className={headerLink}><UserRound className="h-5 w-5" aria-hidden="true" /><span className="hidden sm:inline">Tài khoản</span></Link>
            : <Link href={storeLoginHref("/store")} className={headerLink}><UserRound className="h-5 w-5" aria-hidden="true" />Đăng nhập</Link>}
        </nav>
      </div>
    </header>
  );
}

function FooterLink({ href, children }: { href: string; children: React.ReactNode }) {
  return <Link href={href} className="block py-1 transition hover:text-brand-700">{children}</Link>;
}

export function StorefrontFooter() {
  const { signedIn } = useStorefrontAuth();
  return (
    <footer className="mt-10 border-t border-soft bg-canvas-50 pb-24 pt-8 text-sm text-ink-500 sm:pb-10">
      <div className="mx-auto grid max-w-[1200px] gap-8 px-4 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr]">
        <div>
          <span className="inline-flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-700 text-sm font-extrabold text-gold-300">1</span>
            <span className="font-display text-base font-extrabold text-ink-900">1giaovien</span>
          </span>
          <p className="mt-3 max-w-[34ch] leading-6">Kho tiện ích dành cho giáo viên: mini game, tài nguyên và dịch vụ làm theo yêu cầu.</p>
        </div>
        <div>
          <h2 className="text-xs font-bold uppercase tracking-wider text-ink-900">Kho tiện ích</h2>
          <div className="mt-2">
            <FooterLink href="/store">Tất cả sản phẩm</FooterLink>
            <FooterLink href="/store?type=MINI_APP">Mini Game</FooterLink>
            <FooterLink href="/store?type=SERVICE">Dịch vụ</FooterLink>
            <FooterLink href="/store?access=PRO_INCLUDED">Miễn phí cho Pro</FooterLink>
          </div>
        </div>
        <div>
          <h2 className="text-xs font-bold uppercase tracking-wider text-ink-900">1giaovien</h2>
          <div className="mt-2">
            <FooterLink href={appHref("/dashboard")}>Về trang chính</FooterLink>
            <FooterLink href={appHref("/pricing")}>Bảng giá &amp; gói Pro</FooterLink>
            {signedIn
              ? <FooterLink href={appHref("/dashboard")}>Tài khoản của tôi</FooterLink>
              : <FooterLink href={storeLoginHref("/store")}>Đăng nhập</FooterLink>}
          </div>
        </div>
      </div>
    </footer>
  );
}

const mobileLink = "flex flex-col items-center gap-0.5 py-1 text-[10.5px] font-semibold text-ink-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500";

export function StorefrontMobileNav() {
  const { signedIn } = useStorefrontAuth();
  return (
    <nav aria-label="Điều hướng Kho tiện ích" data-storefront-mobile-nav className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-4 border-t border-soft bg-canvas-50 pb-[max(0.375rem,env(safe-area-inset-bottom))] pt-1.5 sm:hidden">
      <Link href="/store" className={mobileLink}><LayoutDashboard className="h-5 w-5" aria-hidden="true" />Trang chủ</Link>
      <a href="#store-categories" className={mobileLink}><LayoutGrid className="h-5 w-5" aria-hidden="true" />Danh mục</a>
      <Link href="/store?access=PRO_INCLUDED" className={mobileLink}><Sparkles className="h-5 w-5" aria-hidden="true" />Pro</Link>
      {signedIn
        ? <Link href={appHref("/dashboard")} className={mobileLink}><UserRound className="h-5 w-5" aria-hidden="true" />Tôi</Link>
        : <Link href={storeLoginHref("/store")} className={mobileLink}><UserRound className="h-5 w-5" aria-hidden="true" />Đăng nhập</Link>}
    </nav>
  );
}

export const storefrontSectionLink = "inline-flex items-center gap-1 text-sm font-semibold text-brand-700 hover:text-brand-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500";

export function StorefrontSectionLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} prefetch={false} className={storefrontSectionLink}>
      {children}<ArrowRight className="h-4 w-4" aria-hidden="true" />
    </Link>
  );
}
