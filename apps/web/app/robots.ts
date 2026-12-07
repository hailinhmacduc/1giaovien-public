import type { MetadataRoute } from "next";
import { siteUrl } from "../lib/seo/site-url.js";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{
      userAgent: "*",
      allow: "/",
      disallow: [
        "/admin",
        "/api",
        "/auth",
        "/dashboard",
        "/lessons",
        "/materials",
        "/settings",
        "/so-chu-nhiem",
        // Tiền tố "/store" chặn luôn /store-demo — không cần dòng riêng.
        "/store",
        "/templates",
        "/toolkit",
      ],
    }],
    sitemap: `${siteUrl()}/sitemap.xml`,
  };
}
