import React from "react";
import Image from "next/image";

export function LibraryHeader() {
  return (
    <header className="lesson-library-header relative overflow-hidden rounded-2xl border border-canvas-300 bg-canvas-50 px-5 py-5 shadow-sm sm:px-6 sm:py-6">
      <div className="relative z-10 max-w-3xl">
        <h1 className="text-xl font-semibold leading-tight tracking-tight text-ink-900 sm:text-2xl">Thư viện chia sẻ</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-ink-500">Khám phá những giáo án hữu ích được thầy cô chia sẻ — tham khảo, dùng mẫu và tiếp tục chỉnh sửa theo lớp học của bạn.</p>
      </div>
      <Image aria-hidden src="/lesson-template-library/chim-lac-wide.webp" alt="" width={640} height={220} className="pointer-events-none absolute -right-8 top-1 h-16 w-56 object-contain object-right opacity-10 sm:h-20 sm:w-72" />
      <Image aria-hidden src="/lesson-template-library/trong-dong-quarter.webp" alt="" width={512} height={512} className="pointer-events-none absolute -right-16 -top-20 h-52 w-52 opacity-[0.05] sm:h-64 sm:w-64" />
    </header>
  );
}
