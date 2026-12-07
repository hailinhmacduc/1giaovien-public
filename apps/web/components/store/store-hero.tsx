"use client";

import React from "react";
import { ChimLac, DongSonDrum, Lotus } from "../ui/culture.js";
import { ArrowRight, Sparkles } from "../ui/icons.js";
import { appHref } from "../../lib/store/urls.js";
import type { StoreBannerDto } from "../../lib/store/types.js";

/**
 * Shown until an Admin publishes a real banner. It is drawn entirely in CSS and
 * SVG rather than from an uploaded image, so it stays sharp and reflows at any
 * width instead of letterboxing a fixed-size picture. The copy describes the
 * catalogue itself — it never advertises an offer that does not exist.
 */
export function StoreDefaultBanner({ onExplore }: { onExplore: () => void }) {
  return (
    <section aria-label="Giới thiệu Kho tiện ích" className="relative isolate h-full min-h-[240px] overflow-hidden rounded-xl bg-gradient-to-br from-brand-900 via-brand-800 to-brand-900 px-5 py-7 shadow-card sm:px-8 sm:py-9">
      <DongSonDrum aria-hidden="true" className="pointer-events-none absolute -right-[8%] -top-[30%] h-[190%] w-auto text-[rgba(224,166,66,0.16)]" />
      <Lotus aria-hidden="true" className="pointer-events-none absolute -bottom-6 right-[6%] hidden h-28 w-auto text-[rgba(224,166,66,0.35)] sm:block" />
      <Lotus aria-hidden="true" className="pointer-events-none absolute -bottom-3 right-[26%] hidden h-16 w-auto text-[rgba(224,166,66,0.22)] lg:block" />
      <ChimLac aria-hidden="true" className="pointer-events-none absolute right-[4%] top-5 hidden h-12 w-auto text-[rgba(255,233,181,0.7)] lg:block" />
      <div className="relative max-w-[34rem]">
        <p className="text-xs font-bold tracking-[0.16em] text-gold-300">KHO TIỆN ÍCH</p>
        <h2 className="mt-2 font-display text-xl font-bold leading-tight text-white sm:text-2xl lg:text-[1.75rem]">Mini game, tài nguyên và dịch vụ cho lớp học</h2>
        <p className="mt-2 text-sm leading-6 text-brand-100">Chọn nhanh công cụ dạy học, tải về dùng được ngay trong tiết tới.</p>
        <button type="button" onClick={onExplore} className="mt-5 inline-flex items-center gap-2 rounded-full bg-gold-400 px-5 py-2.5 text-sm font-bold text-gold-900 transition hover:bg-gold-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-200 focus-visible:ring-offset-2 focus-visible:ring-offset-brand-900">Khám phá Mini Game <ArrowRight className="h-4 w-4" aria-hidden="true" /></button>
      </div>
    </section>
  );
}

export function StorePromoBanner({ banner }: { banner: StoreBannerDto }) {
  return (
    <a
      href={banner.ctaHref}
      data-store-banner-frame
      className="relative isolate block h-full min-h-[240px] overflow-hidden rounded-xl bg-brand-900 text-white shadow-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
    >
      <picture className="absolute inset-0 z-0 block">
        {banner.mobileImageUrl ? <source media="(max-width: 639px)" srcSet={banner.mobileImageUrl} /> : null}
        <img src={banner.desktopImageUrl} alt="" className="h-full w-full object-cover" />
      </picture>
      <div data-store-banner-copy className="sr-only">
        <h2>{banner.headline}</h2>
        <p>{banner.subheadline}</p>
        <span>{banner.ctaLabel}</span>
      </div>
    </a>
  );
}

/**
 * The one promotion the storefront can honestly make on its own: Pro unlocks
 * the items the catalogue already labels "Miễn phí cho Pro". It links to the
 * real pricing page rather than quoting a price the catalogue does not own.
 */
export function StoreProPromo() {
  return (
    <a href={appHref("/pricing?source=store&recommended=PRO")} className="flex h-full flex-col justify-between gap-2 rounded-xl bg-gradient-to-br from-gold-200 to-gold-400 p-4 text-gold-900 shadow-card transition hover:brightness-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">
      <div>
        <span className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide"><Sparkles className="h-4 w-4" aria-hidden="true" />Thành viên Pro</span>
        <p className="mt-2 font-display text-base font-bold leading-snug">Tài nguyên gắn nhãn Pro tải miễn phí</p>
      </div>
      <span className="inline-flex items-center gap-1 text-sm font-bold">Xem quyền lợi <ArrowRight className="h-4 w-4" aria-hidden="true" /></span>
    </a>
  );
}
