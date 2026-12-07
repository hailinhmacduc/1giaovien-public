import React from "react";
import Image from "next/image";
import Link from "next/link";
import { Dancing_Script } from "next/font/google";
import { FACEBOOK_GROUP_URL, ZALO_GROUP_URL } from "../../lib/community-links.js";
import { isPublicAccessPaused } from "../../lib/public-access.js";
import { Motif } from "../ui/culture.js";
import "./landing.css";

/**
 * Khung chung của mọi trang công khai (trang chủ, chính sách, điều khoản):
 * thanh điều hướng trên cùng và chân trang.
 *
 * Tách khỏi `landing-page.tsx` vì các trang pháp lý phải dùng đúng một bộ
 * header/footer với trang chủ — nếu nhân bản, chỉ cần đổi một link là hai nơi
 * lệch nhau. Mọi style vẫn nằm trong `landing.css` dưới `.lp`, nên trang dùng
 * khung này phải bọc trong `<div className={`lp ${dancingScript.variable}`}>`.
 */

export const dancingScript = Dancing_Script({
  subsets: ["latin", "vietnamese"],
  weight: ["600"],
  display: "swap",
  variable: "--font-dancing",
});

export const SIGN_UP_HREF = "/login?mode=sign-up";

/** Địa chỉ tiếp nhận mọi yêu cầu hỗ trợ và yêu cầu về dữ liệu cá nhân. */
export const SUPPORT_EMAIL = "support@example.com";

/** Giờ làm việc của đầu mối hỗ trợ, hiển thị cạnh email ở chân trang. */
export const SUPPORT_HOURS = "Thứ 2 – Thứ 6, 8:00 – 17:00";

/**
 * Điều hướng chính. Link dạng `/#id` (không phải `#id`) để các trang pháp lý
 * cũng nhảy đúng về mục tương ứng ở trang chủ.
 */
const NAV_LINKS: Array<{ href: string; label: string }> = [
  { href: "/#tinh-nang", label: "Tính năng" },
  { href: "/#cach-hoat-dong", label: "Cách hoạt động" },
  { href: "/#trai-nghiem", label: "Trải nghiệm" },
  { href: "/#vi-sao", label: "Vì sao chọn" },
  { href: "/#cong-dong", label: "Cộng đồng" },
];

export function SiteHeader({ paused = isPublicAccessPaused() }: { paused?: boolean }) {
  return (
    <header className="topbar">
      <div className="wrap row">
        <Link className="brand" href="/">
          <Image src="/logo-1giaovien.png" alt="1giaovien" width={102} height={30} priority />
        </Link>
        <nav className="nav">
          {NAV_LINKS.map((link) => (
            <a key={link.href} href={link.href}>
              {link.label}
            </a>
          ))}
        </nav>
        <span className="spacer" />
        <div className="acts">
          <Link className={`btn ${paused ? "btn-gold" : "btn-ghost"}`} href="/login" prefetch={paused ? false : undefined}>
            Đăng nhập
          </Link>
          {!paused && (
            <Link className="btn btn-gold" href={SIGN_UP_HREF}>
              Dùng thử miễn phí
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}

export function SiteFooter({ paused = isPublicAccessPaused() }: { paused?: boolean }) {
  return (
    <footer>
      <Motif name="drum" className="amb amb-drum-footer" />
      <div className="wrap">
        <div className="fgrid">
          <div>
            <Image src="/logo-1giaovien.png" alt="1giaovien" width={102} height={30} className="flogo" />
            <p className="fnote">Đồng hành cùng giáo viên Việt Nam trong hành trình đổi mới giáo dục.</p>
          </div>
          <div>
            <h5>Sản phẩm</h5>
            <ul>
              <li>
                <a href="/#tinh-nang">Giáo án</a>
              </li>
              <li>
                <a href="/#tinh-nang">Slide bài giảng</a>
              </li>
              <li>
                <a href="/#tinh-nang">Đề kiểm tra</a>
              </li>
              <li>
                <a href="/#tinh-nang">Phiếu học tập</a>
              </li>
              <li>
                <a href="/#tinh-nang">Sổ chủ nhiệm</a>
              </li>
            </ul>
          </div>
          <div>
            <h5>Hỗ trợ</h5>
            <ul>
              <li>
                <Link href="/login" prefetch={paused ? false : undefined}>Đăng nhập</Link>
              </li>
              {!paused && (
                <>
                  <li><Link href="/pricing">Bảng giá</Link></li>
                  <li><Link href={SIGN_UP_HREF}>Tạo tài khoản</Link></li>
                  <li><Link href="/forgot-password">Quên mật khẩu</Link></li>
                </>
              )}
            </ul>
          </div>
          <div>
            <h5>Pháp lý</h5>
            <ul>
              <li>
                <Link href="/privacy">Chính sách quyền riêng tư</Link>
              </li>
              <li>
                <Link href="/terms">Điều khoản sử dụng</Link>
              </li>
              <li>
                <Link href="/privacy#quyen-cua-ban">Yêu cầu xoá dữ liệu</Link>
              </li>
              <li>
                <Link href="/privacy#tre-em">Bảo vệ dữ liệu trẻ em</Link>
              </li>
            </ul>
          </div>
          <div>
            <h5>Cộng đồng</h5>
            <ul>
              <li>
                <a href={ZALO_GROUP_URL} target="_blank" rel="noopener noreferrer">
                  Nhóm Zalo 1giaovien
                </a>
              </li>
              <li>
                <a href={FACEBOOK_GROUP_URL} target="_blank" rel="noopener noreferrer">
                  Giáo viên 5.0 trên Facebook
                </a>
              </li>
            </ul>
          </div>
          <div>
            <h5>Liên hệ</h5>
            <ul>
              <li>
                <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>
              </li>
              <li>{SUPPORT_HOURS}</li>
            </ul>
          </div>
        </div>
        <div className="fbot">
          <span>© {new Date().getFullYear()} 1giaovien. All rights reserved.</span>
          <span className="sealtext">Vì những người gieo tri thức</span>
        </div>
      </div>
    </footer>
  );
}
