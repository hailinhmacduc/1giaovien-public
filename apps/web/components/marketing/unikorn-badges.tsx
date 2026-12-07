import React from "react";

/**
 * Badge Unikorn.vn ở hero trang chủ.
 *
 * Vì sao dùng `<img>` thường chứ không phải `next/image`:
 * - Endpoint trả `image/svg+xml`, mà `next/image` phải bật `dangerouslyAllowSVG`
 *   mới nhận — một cờ nới lỏng bảo mật cho TOÀN BỘ ảnh của ứng dụng, chỉ để
 *   phục vụ hai badge.
 * - Badge là dữ liệu sống: hạng và số lượt vote đổi hằng ngày. `next/image` sẽ
 *   tối ưu hoá rồi cache lại qua máy chủ của mình, nên badge dễ bị đóng băng ở
 *   số cũ.
 * SVG nạp qua `<img>` không chạy script (đã kiểm: badge không chứa `<script>`
 * hay `foreignObject`), nên đây là cách nhúng an toàn.
 *
 * Kích thước nội tại được khai đúng theo SVG gốc — `viewBox` của badge
 * "có mặt trên" là 256×64 và của badge "Product of the Day" là 264×64. Đoạn
 * nhúng mà Unikorn cấp ghi 250×64 cho cả hai, làm badge bị bóp ngang ~5% và
 * méo chữ; ở đây khai số thật rồi để CSS co giãn theo tỉ lệ.
 *
 * Giữ `width`/`height` trên thẻ `<img>` cùng với `height:auto` trong CSS để
 * trình duyệt tự suy ra `aspect-ratio` và chừa đúng chỗ trước khi ảnh tải về —
 * không gây nhảy layout (CLS).
 */

const PRODUCT_URL = "https://unikorn.vn/p/1giaovien?ref=embed-1giaovien";

/** `light` cho nền tối của hero: badge nền trắng nổi rõ trên dải xanh. */
const THEME = "light";

interface Badge {
  /** Đường dẫn con của widget; rỗng là badge "có mặt trên". */
  path: string;
  width: number;
  height: number;
  alt: string;
  className: string;
}

const BADGES: Badge[] = [
  {
    path: "",
    width: 256,
    height: 64,
    alt: "1giaovien có mặt trên Unikorn.vn",
    className: "ub-featured",
  },
  {
    path: "/rank",
    width: 264,
    height: 64,
    alt: "1giaovien — Product of the Day trên Unikorn.vn",
    className: "ub-rank",
  },
];

function badgeSrc(path: string): string {
  return `https://unikorn.vn/api/widgets/badge/1giaovien${path}?theme=${THEME}&type=daily`;
}

export function UnikornBadges() {
  return (
    <div className="unikorn">
      {BADGES.map((badge) => (
        <a
          key={badge.path || "featured"}
          className={badge.className}
          href={PRODUCT_URL}
          target="_blank"
          rel="noopener noreferrer"
        >
          <img
            src={badgeSrc(badge.path)}
            alt={badge.alt}
            width={badge.width}
            height={badge.height}
            loading="lazy"
            decoding="async"
          />
        </a>
      ))}
    </div>
  );
}
