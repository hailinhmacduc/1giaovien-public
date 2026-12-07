import type { Metadata } from "next";
import { PrivacyPage } from "../../components/marketing/privacy-page.js";

/**
 * `/privacy` — trang công khai, không cần đăng nhập. Trang đăng nhập đã trỏ
 * tới đường dẫn này từ trước nên không được đổi slug.
 */

export const metadata: Metadata = {
  title: "Chính sách quyền riêng tư và bảo vệ dữ liệu cá nhân — 1giaovien",
  description:
    "1giaovien cam kết không thu thập, không sử dụng và không mua bán dữ liệu cá nhân vì mục đích trái pháp luật. Chính sách nêu rõ dữ liệu được xử lý, mục đích, thời hạn lưu trữ, quyền của người dùng và căn cứ theo Luật Bảo vệ dữ liệu cá nhân 2025 (91/2025/QH15).",
  openGraph: {
    title: "Chính sách quyền riêng tư — 1giaovien",
    description:
      "Cam kết bảo vệ dữ liệu cá nhân của giáo viên, học sinh và phụ huynh theo Luật Bảo vệ dữ liệu cá nhân số 91/2025/QH15 và Nghị định 356/2025/NĐ-CP.",
    type: "article",
    locale: "vi_VN",
  },
};

export default function PrivacyRoute() {
  return <PrivacyPage />;
}
