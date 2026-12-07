import React from "react";
import { ChimLac, DongSonDrum } from "../ui/culture.js";
import { CalendarCheck } from "../ui/icons.js";

export function TimetableBanner() {
  return (
    <section aria-label="Thời khoá biểu dạy học" className="relative isolate overflow-hidden rounded-2xl bg-gradient-to-br from-brand-900 via-brand-800 to-brand-900 px-5 py-7 shadow-card sm:px-8">
      <DongSonDrum aria-hidden="true" className="pointer-events-none absolute -right-[6%] -top-[40%] h-[210%] w-auto text-[rgba(224,166,66,0.16)]" />
      <ChimLac aria-hidden="true" className="pointer-events-none absolute left-[3%] top-4 hidden h-10 w-auto text-[rgba(255,233,181,0.75)] lg:block" />
      <div className="relative flex max-w-[34rem] items-center gap-4">
        {/* Huy hiệu vuông bo tròn đứng trước tiêu đề, như bản vẽ: nó neo mắt
            vào đầu dải băng và tách tiêu đề khỏi hoạ tiết trống đồng phía sau. */}
        <span aria-hidden="true" className="hidden h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-white/15 ring-1 ring-inset ring-white/25 sm:flex">
          <CalendarCheck className="h-8 w-8 text-gold-200" />
        </span>
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-bold leading-tight text-white sm:text-3xl">Thời khoá biểu dạy học</h1>
          <p className="mt-2 text-sm leading-6 text-brand-100">Quản lý lịch dạy, sắp xếp thời gian khoa học, chủ động hơn mỗi ngày.</p>
        </div>
      </div>
      <div className="absolute bottom-6 right-6 hidden text-right lg:block">
        <p className="font-display text-sm italic leading-6 text-brand-50">
          <span className="block">&ldquo; Dạy học hôm nay</span>
          <span className="block">kiến tạo ngày mai &rdquo;</span>
        </p>
        <span aria-hidden="true" className="mt-1.5 ml-auto block h-0.5 w-16 rounded-full bg-gold-300" />
      </div>
    </section>
  );
}
