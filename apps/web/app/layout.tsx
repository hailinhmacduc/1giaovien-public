import type { Metadata } from "next";
import { Inter, Be_Vietnam_Pro } from "next/font/google";
import { AnalyticsTrafficTracker } from "../components/analytics-traffic-tracker.js";
import { GoogleAnalytics } from "../components/analytics/google-analytics.js";
import { GoogleTagManager } from "../components/analytics/google-tag-manager.js";
import { FacebookPixel } from "../components/analytics/facebook-pixel.js";
import { CustomTrackingCode } from "../components/analytics/custom-tracking-code.js";
import { getGoogleIntegrationConfig } from "../lib/analytics/google-integration-config.js";
import { isPublicAccessPaused } from "../lib/public-access.js";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });
const beVietnamPro = Be_Vietnam_Pro({
  subsets: ["latin", "vietnamese"],
  weight: ["400", "600", "700", "800"],
  display: "swap",
  variable: "--font-be-vietnam",
});

/**
 * Layout này đọc mã theo dõi từ database, nên nếu để Next prerender tĩnh thì mã
 * bị đóng băng vào HTML lúc build. Đúng những trang khách vãng lai vào đầu tiên
 * (`/`, `/login`, `/pricing`, `/demo`) đều tĩnh, nên đổi mã trong admin sẽ không
 * bao giờ tới được nơi cần đo. Khai revalidate biến chúng thành ISR: vẫn phục vụ
 * bằng HTML dựng sẵn, nhưng tự dựng lại nên cấu hình mới tới nơi trong vòng một
 * phút mà không cần build lại. 60 giây khớp với TTL cache cấu hình.
 */
export const revalidate = 60;

export async function generateMetadata(): Promise<Metadata> {
  const siteVerification = isPublicAccessPaused() ? null : (await getGoogleIntegrationConfig()).siteVerification;
  return {
    title: "1giaovien",
    description: "Trợ lý soạn giáo án AI cho giáo viên Việt Nam",
    ...(siteVerification ? { verification: { google: siteVerification } } : {}),
  };
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  if (isPublicAccessPaused()) {
    return (
      <html lang="vi" className={`${inter.variable} ${beVietnamPro.variable}`}>
        <body className="min-h-screen bg-canvas-50 font-sans text-ink-900 antialiased">{children}</body>
      </html>
    );
  }

  const { measurementId, gtmContainerId, facebookPixelId, customCodeTop, customCodeBottom } = await getGoogleIntegrationConfig();
  return (
    <html lang="vi" className={`${inter.variable} ${beVietnamPro.variable}`}>
      <body className="min-h-screen bg-canvas-50 font-sans text-ink-900 antialiased">
        <CustomTrackingCode code={customCodeTop} position="top" />
        <AnalyticsTrafficTracker />
        {children}
        <GoogleAnalytics measurementId={measurementId} />
        <GoogleTagManager containerId={gtmContainerId} />
        <FacebookPixel pixelId={facebookPixelId} />
        <CustomTrackingCode code={customCodeBottom} position="bottom" />
      </body>
    </html>
  );
}
