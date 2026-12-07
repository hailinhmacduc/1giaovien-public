/**
 * Logo của dịch vụ bên ngoài, vẽ nội tuyến bằng SVG.
 *
 * KHÔNG bỏ vào `icons.tsx`: file đó được sinh tự động từ bảng ánh xạ
 * lucide→phosphor và tự dặn "sửa bảng rồi sinh lại, đừng sửa tay". Đây cũng
 * không phải icon giao diện — chúng là **dấu hiệu nhận diện thương hiệu**, nên
 * giữ đúng màu gốc thay vì ăn theo `currentColor` như icon thường.
 *
 * Vẽ nội tuyến chứ không tải từ CDN: trang nằm sau tường đăng nhập, thêm một
 * yêu cầu mạng cho một hình 16px là không đáng, và ảnh hỏng lúc mạng chập chờn
 * thì hàng trong danh sách mất luôn dấu hiệu nhận biết.
 */
import React from "react";

export interface BrandIconProps {
  className?: string;
}

/** Chữ "G" bốn màu của Google. */
export function GoogleMark({ className }: BrandIconProps) {
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden="true" focusable="false">
      <path
        fill="#4285F4"
        d="M45.12 24.5c0-1.56-.14-3.06-.4-4.5H24v8.51h11.84c-.51 2.75-2.06 5.08-4.39 6.64v5.52h7.11c4.16-3.83 6.56-9.47 6.56-16.17z"
      />
      <path
        fill="#34A853"
        d="M24 46c5.94 0 10.92-1.97 14.56-5.33l-7.11-5.52c-1.97 1.32-4.49 2.1-7.45 2.1-5.73 0-10.58-3.87-12.31-9.07H4.34v5.7C7.96 41.07 15.4 46 24 46z"
      />
      <path
        fill="#FBBC05"
        d="M11.69 28.18c-.44-1.32-.69-2.73-.69-4.18s.25-2.86.69-4.18v-5.7H4.34C2.85 17.09 2 20.45 2 24s.85 6.91 2.34 9.88l7.35-5.7z"
      />
      <path
        fill="#EA4335"
        d="M24 10.75c3.23 0 6.13 1.11 8.41 3.29l6.31-6.31C34.91 4.18 29.93 2 24 2 15.4 2 7.96 6.93 4.34 14.12l7.35 5.7c1.73-5.2 6.58-9.07 12.31-9.07z"
      />
    </svg>
  );
}

/**
 * Zalo: khối bo tròn xanh với chữ "Zalo" trắng.
 *
 * Dùng `<text>` thay vì dựng lại đường nét của wordmark: ở cỡ 16–20px trong
 * danh sách, chi tiết đường nét không nhìn thấy được, còn khối xanh `#0068FF`
 * mới là thứ người dùng nhận ra. `textLength` ghim bề ngang để chữ không đội
 * hình trên máy thiếu phông.
 */
export function ZaloMark({ className }: BrandIconProps) {
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden="true" focusable="false">
      <rect x="2" y="2" width="44" height="44" rx="12" fill="#0068FF" />
      <text
        x="24"
        y="31"
        textAnchor="middle"
        textLength="32"
        lengthAdjust="spacingAndGlyphs"
        fill="#FFFFFF"
        fontSize="17"
        fontWeight="700"
        fontFamily="system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"
      >
        Zalo
      </text>
    </svg>
  );
}

/**
 * Facebook: khối bo tròn xanh với chữ "f" trắng.
 *
 * Cùng lý do với {@link ZaloMark}: ở cỡ nhỏ, khối xanh `#1877F2` mới là dấu
 * hiệu người dùng nhận ra, nên vẽ chữ thay vì dựng lại đường nét wordmark.
 */
export function FacebookMark({ className }: BrandIconProps) {
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden="true" focusable="false">
      <rect x="2" y="2" width="44" height="44" rx="12" fill="#1877F2" />
      <path
        fill="#FFFFFF"
        d="M27.6 40V25.8h4.8l.7-5.6h-5.5v-3.5c0-1.6.5-2.7 2.8-2.7h2.9V9c-.5-.07-2.2-.22-4.2-.22-4.2 0-7 2.55-7 7.24v4.18h-4.7v5.6h4.7V40h5.5z"
      />
    </svg>
  );
}

/**
 * Dấu Excel: tờ giấy trắng, góc gập, ô xanh lá mang chữ X.
 *
 * Vẽ theo đúng tinh thần logo Microsoft Excel (xanh #107C41) chứ không dùng
 * icon bảng tính chung chung: nút "Nhập lịch (Excel)" nhận một tệp .xlsx thật,
 * và một dấu hiệu đúng thương hiệu nói điều đó nhanh hơn mọi dòng chữ.
 */
export function ExcelMark({ className }: BrandIconProps) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true" focusable="false">
      <path fill="#F3F6F4" d="M4 2.6h9.2L20 9v12.4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V3.6a1 1 0 0 1 1-1z" />
      <path fill="#C8D5CC" d="M13.2 2.6 20 9h-5.8a1 1 0 0 1-1-1V2.6z" />
      <rect x="2" y="8.4" width="11.2" height="11.2" rx="1.6" fill="#107C41" />
      <path
        fill="#FFFFFF"
        d="M5.1 10.9h1.7l1 1.9 1.05-1.9h1.65l-1.85 3.1 1.9 3.2H8.8l-1.05-2-1.05 2H5.05l1.9-3.2z"
      />
    </svg>
  );
}

/** Dấu PDF: cùng dáng tờ giấy với Excel, đổi sang đỏ Acrobat. */
export function PdfMark({ className }: BrandIconProps) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true" focusable="false">
      <path fill="#FDF3F2" d="M4 2.6h9.2L20 9v12.4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V3.6a1 1 0 0 1 1-1z" />
      <path fill="#F3C9C4" d="M13.2 2.6 20 9h-5.8a1 1 0 0 1-1-1V2.6z" />
      <rect x="2" y="8.4" width="11.2" height="11.2" rx="1.6" fill="#D93025" />
      <path
        fill="#FFFFFF"
        d="M5.2 10.9h2.4c1.2 0 2 .75 2 1.9s-.8 1.95-2 1.95H6.6v2.35H5.2zm1.4 1.15v1.55h.85c.5 0 .8-.3.8-.78s-.3-.77-.8-.77z"
      />
    </svg>
  );
}
