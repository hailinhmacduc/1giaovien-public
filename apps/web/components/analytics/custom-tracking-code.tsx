"use client";

import React from "react";
import { usePathname } from "next/navigation";
import { isTrackedPath } from "./google-analytics.js";

/**
 * Chèn nguyên đoạn mã người vận hành dán trong admin vào trang.
 *
 * Vì sao chèn ở phía máy chủ chứ không phải bằng JavaScript sau khi tải: đoạn
 * mã nằm sẵn trong HTML gốc thì trình duyệt chạy nó ngay lúc phân tích trang,
 * nên không mất lượt xem của người rời đi sớm, và thẻ <noscript> mới có tác
 * dụng thật. Nếu chèn bằng innerHTML sau khi tải thì các thẻ <script> bên trong
 * KHÔNG chạy — đó là luật của trình duyệt, không phải thứ vòng tránh được.
 *
 * Đây là client component chỉ vì cần usePathname để loại trừ /admin. Nội dung
 * vẫn được dựng ở máy chủ trong lượt tải đầu, đúng như mong muốn.
 *
 * Về vị trí: "top" nằm ngay sau thẻ <body> mở, "bottom" nằm cuối <body>. Cố ý
 * KHÔNG chèn vào <head>: muốn đưa HTML thô vào <head> thì phải tự phân tích
 * chuỗi thành phần tử React, vừa mong manh vừa dễ sinh HTML hỏng. Mọi đoạn
 * nhúng theo dõi thật đều chạy đúng khi đặt đầu <body>. Riêng thẻ meta xác minh
 * quyền sở hữu thì bắt buộc phải ở <head>, và đã có ô riêng lo việc đó.
 */
export function CustomTrackingCode({ code, position }: { code: string | null; position: "top" | "bottom" }): JSX.Element | null {
  const pathname = usePathname();
  if (!code || !isTrackedPath(pathname)) return null;
  return <div data-custom-tracking={position} dangerouslySetInnerHTML={{ __html: code }} />;
}
