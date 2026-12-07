import { afterEach, expect, it, vi } from "vitest";
import robots from "../app/robots.js";
import sitemap from "../app/sitemap.js";

afterEach(() => { vi.unstubAllEnvs(); });

it("chặn admin, api và toàn bộ khu vực đã đăng nhập", () => {
  const rules = robots().rules;
  const rule = Array.isArray(rules) ? rules[0] : rules;
  const disallow = rule!.disallow as string[];
  for (const blocked of ["/admin", "/api", "/dashboard", "/lessons", "/materials", "/settings", "/store", "/toolkit", "/templates", "/so-chu-nhiem", "/auth"]) {
    expect(disallow).toContain(blocked);
  }
  expect(rule!.allow).toBe("/");
});

it("mọi tiền tố bị chặn phủ hết route cần đăng nhập, không chặn nhầm trang công khai", () => {
  const rules = robots().rules;
  const rule = Array.isArray(rules) ? rules[0] : rules;
  const disallow = rule!.disallow as string[];
  const blocks = (path: string) => disallow.some(prefix => path.startsWith(prefix));
  // /store-demo được phủ nhờ tiền tố /store; /toolkit chỉ có route con.
  for (const path of ["/store", "/store/abc", "/store-demo/a/b/c.html", "/toolkit/slides", "/admin/acquisition", "/templates/contributions", "/auth/callback"]) {
    expect(blocks(path)).toBe(true);
  }
  for (const path of ["/login", "/pricing", "/demo", "/"]) {
    expect(blocks(path)).toBe(false);
  }
});

it("trỏ sitemap về domain production khi không đặt biến", () => {
  expect(robots().sitemap).toBe("https://1giaovien.example/sitemap.xml");
});

it("tôn trọng NEXT_PUBLIC_SITE_URL và cắt dấu gạch chéo thừa", () => {
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://staging.1giaovien.example/");
  expect(robots().sitemap).toBe("https://staging.1giaovien.example/sitemap.xml");
  expect(sitemap()[0]!.url).toBe("https://staging.1giaovien.example/login");
});

it("sitemap chỉ liệt kê trang công khai, không có trang cần đăng nhập", () => {
  const urls = sitemap().map(entry => entry.url);
  expect(urls).toEqual([
    "https://1giaovien.example/login",
    "https://1giaovien.example/pricing",
    "https://1giaovien.example/demo",
  ]);
  expect(urls.some(url => url.includes("/admin") || url.includes("/dashboard"))).toBe(false);
});

it("không đóng dấu lastModified — mỗi lần build sẽ báo sai là cả ba trang vừa đổi", () => {
  expect(sitemap().every(entry => entry.lastModified === undefined)).toBe(true);
});
