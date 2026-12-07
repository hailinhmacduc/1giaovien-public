"use client";

import React from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight, Upload } from "../ui/icons.js";

/** A lightweight invitation to contribute, shown before the library filters. */
export function ShareBanner() {
  return (
    <section
      aria-labelledby="share-banner-title"
      className="grid overflow-hidden rounded-2xl border border-brand-200 bg-brand-50 shadow-sm md:grid-cols-[minmax(0,1fr)_minmax(300px,0.9fr)]"
    >
      <div className="flex flex-col justify-center p-5 sm:p-7 lg:p-8">
        <span className="w-fit rounded-full bg-white/80 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.12em] text-brand-700">
          Cộng đồng giáo viên
        </span>
        <h2 id="share-banner-title" className="mt-3 max-w-xl text-xl font-semibold leading-tight tracking-tight text-ink-900 sm:text-2xl">
          Chia sẻ giáo án, lan tỏa điều hay
        </h2>
        <p className="mt-2 max-w-xl text-sm leading-6 text-ink-600 sm:text-base">
          Bạn có giáo án hoặc tài liệu hay? Chia sẻ để đồng nghiệp cùng tham khảo, tiết kiệm thời gian và thêm cảm hứng cho mỗi tiết dạy.
        </p>
        <div className="mt-5 flex flex-wrap items-center gap-2">
          <Link
            href="/templates/contributions"
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-brand-500 px-4 text-sm font-semibold text-white transition hover:bg-brand-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
          >
            <Upload className="h-4 w-4" aria-hidden="true" />
            Chia sẻ ngay
          </Link>
          <Link
            href="/templates/contributions?step=guide"
            className="inline-flex h-10 items-center gap-1.5 rounded-lg px-3 text-sm font-semibold text-brand-700 transition hover:bg-white/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
          >
            Xem hướng dẫn
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </div>
      </div>
      <div className="relative min-h-[190px] overflow-hidden md:min-h-[230px]">
        <Image
          src="/templates/share-banner.png"
          alt=""
          fill
          sizes="(max-width: 767px) 100vw, 45vw"
          className="object-cover object-center"
          priority
          aria-hidden="true"
        />
      </div>
    </section>
  );
}
