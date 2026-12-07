import type { Metadata } from "next";
import { LandingPage } from "../components/marketing/landing-page.js";

import { isPublicAccessPaused } from "../lib/public-access.js";

export const metadata: Metadata = {
  title: "1giaovien — Soạn giáo án, slide và đề kiểm tra bằng AI",
  description:
    "Nền tảng cho mọi việc dạy học: soạn giáo án bằng AI, tạo slide bài giảng, ra đề kiểm tra, làm phiếu học tập, sổ chủ nhiệm và thời khoá biểu nhắc lịch qua Zalo. Bám sát Chương trình GDPT 2018.",
  openGraph: {
    title: "1giaovien — Một nền tảng cho mọi việc dạy học",
    description:
      "Tiết kiệm 5–10 giờ mỗi tuần: soạn giáo án, tạo slide, ra đề kiểm tra, sổ chủ nhiệm và quản lý lớp trong cùng một chỗ.",
    type: "website",
    locale: "vi_VN",
  },
};

export default function Home() {
  return <LandingPage paused={isPublicAccessPaused()} />;
}
