import type { Metadata } from "next";
import { TermsPage } from "../../components/marketing/terms-page.js";

/**
 * `/terms` — trang công khai, không cần đăng nhập. Trang đăng nhập đã trỏ tới
 * đường dẫn này từ trước nên không được đổi slug.
 */

export const metadata: Metadata = {
  title: "Điều khoản sử dụng — 1giaovien",
  description:
    "Điều khoản sử dụng nền tảng 1giaovien: tài khoản, gói dịch vụ và hạn mức, quyền sở hữu nội dung bạn tạo ra, trách nhiệm khi nhập dữ liệu học sinh và giới hạn của nội dung do AI sinh ra.",
  openGraph: {
    title: "Điều khoản sử dụng — 1giaovien",
    description: "Thoả thuận giữa bạn và 1giaovien khi sử dụng nền tảng soạn giáo án, slide và đề kiểm tra bằng AI.",
    type: "article",
    locale: "vi_VN",
  },
};

export default function TermsRoute() {
  return <TermsPage />;
}
