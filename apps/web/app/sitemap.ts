import type { MetadataRoute } from "next";
import { isPublicAccessPaused } from "../lib/public-access.js";
import { siteUrl } from "../lib/seo/site-url.js";

/** Chỉ những route thực sự phục vụ khách chưa đăng nhập. Mở rộng khi có trang marketing. */
const PUBLIC_PATHS = ["/login", "/pricing", "/demo"] as const;

/**
 * Không có `lastModified`: đóng dấu `new Date()` mỗi lần build sẽ báo với Google
 * rằng cả ba trang vừa đổi ở mọi lượt deploy, làm hỏng đúng tín hiệu mà trang
 * /admin/acquisition sinh ra để đo. Thà không khai còn hơn khai sai.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  const base = siteUrl();
  const paths = isPublicAccessPaused() ? ["/", "/privacy", "/terms"] : PUBLIC_PATHS;
  return paths.map(path => ({
    url: `${base}${path}`,
    changeFrequency: "weekly" as const,
    priority: path === "/login" ? 1 : 0.7,
  }));
}
