import React from "react";
import { FACEBOOK_GROUP_URL, ZALO_GROUP_URL } from "../../lib/community-links.js";
import { ArrowRight } from "../ui/icons.js";
import { Card } from "../ui/card.js";

/** Logo Zalo — chữ trắng trên nền xanh thương hiệu, vẽ tay để khỏi nạp ảnh ngoài. */
function ZaloLogo() {
  return (
    <span
      aria-hidden="true"
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#0068FF] text-[11px] font-bold text-white"
    >
      Zalo
    </span>
  );
}

/** Logo Facebook — chữ "f" dạng SVG inline, cùng kích thước với ZaloLogo. */
function FacebookLogo() {
  return (
    <span
      aria-hidden="true"
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#1877F2] text-white"
    >
      <svg viewBox="0 0 24 24" fill="currentColor" className="h-6 w-6">
        <path d="M13.5 21v-8h2.7l.4-3.1h-3.1V7.9c0-.9.25-1.5 1.55-1.5h1.65V3.6c-.29-.04-1.27-.12-2.41-.12-2.39 0-4.03 1.46-4.03 4.14V9.9H7.5V13h2.76v8z" />
      </svg>
    </span>
  );
}

const GROUPS = [
  {
    href: ZALO_GROUP_URL,
    logo: <ZaloLogo />,
    title: "Nhóm Zalo 1giaovien",
    description: "Hỏi gì đáp nấy trong ngày, có cả đội ngũ phát triển.",
  },
  {
    href: FACEBOOK_GROUP_URL,
    logo: <FacebookLogo />,
    title: "Giáo viên 5.0",
    description: "Nhóm Facebook chia sẻ giáo án, học liệu và mẹo dùng AI.",
  },
];

/**
 * "Tham gia cộng đồng" — hai lối vào nhóm Zalo / Facebook ở cột phải màn Tổng
 * quan. Cột chỉ rộng 320px nên mỗi nhóm là một hàng bấm được (logo → tên →
 * mũi tên), không tách nút riêng: nút thật trong thẻ <a> sẽ là phần tử tương
 * tác lồng nhau. Link dùng chung với trang chủ công khai qua
 * `lib/community-links.ts`.
 */
export function CommunityCta() {
  return (
    <Card decor>
      <h2 className="font-display text-base font-bold text-ink-900">Tham gia cộng đồng</h2>
      <p className="mt-1 text-xs leading-relaxed text-ink-500">
        Hỏi đáp, xin mẫu giáo án và nhận tin tính năng mới sớm nhất.
      </p>

      <div className="mt-3 flex flex-col gap-2">
        {GROUPS.map((group) => (
          <a
            key={group.href}
            href={group.href}
            target="_blank"
            rel="noopener noreferrer"
            className="group flex items-center gap-3 rounded-xl border border-soft bg-canvas-50 p-3 transition hover:border-brand-300 hover:bg-canvas-100"
          >
            {group.logo}
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-ink-900">{group.title}</span>
              <span className="mt-0.5 block text-xs leading-relaxed text-ink-500">{group.description}</span>
            </span>
            <ArrowRight
              className="h-4 w-4 shrink-0 text-brand-600 transition group-hover:translate-x-0.5"
              aria-hidden="true"
            />
          </a>
        ))}
      </div>
    </Card>
  );
}
