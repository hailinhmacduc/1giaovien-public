"use client";

import React, { useEffect } from "react";
import Script from "next/script";
import { usePathname } from "next/navigation";
import { isTrackedPath } from "./google-analytics.js";

declare global {
  interface Window {
    fbq?: ((...args: unknown[]) => void) & { callMethod?: (...args: unknown[]) => void };
    _fbq?: unknown;
  }
}

/**
 * Đoạn khởi tạo CHỈ gọi fbq('init'), cố ý không gọi fbq('track','PageView').
 * Đây là app một trang: phần lớn điều hướng không tải lại trang, nên nếu để
 * đoạn nhúng mặc định bắn PageView một lần lúc tải thì mọi lần chuyển trang sau
 * đó không được đếm. PageViewReporter bên dưới bắn cả lượt đầu lẫn mọi lần đổi
 * đường dẫn — cùng cách GoogleAnalytics dùng send_page_view:false.
 */
function initScript(pixelId: string): string {
  return `!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init','${pixelId}');`;
}

function PageViewReporter(): null {
  const pathname = usePathname();
  useEffect(() => {
    if (!isTrackedPath(pathname)) return;
    window.fbq?.("track", "PageView");
  }, [pathname]);
  return null;
}

/**
 * Dùng chung luật loại trừ /admin với GoogleAnalytics và GoogleTagManager —
 * gọi lại isTrackedPath thay vì chép luật, để ba nơi không bao giờ lệch nhau.
 */
export function FacebookPixel({ pixelId }: { pixelId: string | null }): JSX.Element | null {
  const pathname = usePathname();
  if (!pixelId || !isTrackedPath(pathname)) return null;
  return (
    <>
      <Script id="facebook-pixel-init" strategy="afterInteractive">
        {initScript(pixelId)}
      </Script>
      <PageViewReporter />
      {/*
        React không gắn con JSX vào bên trong <noscript> (cùng lý do đã gặp ở
        GoogleTagManager), nên phải dựng bằng dangerouslySetInnerHTML thì thẻ
        img mới thực sự nằm trong markup.
      */}
      <noscript
        dangerouslySetInnerHTML={{
          __html: `<img height="1" width="1" style="display:none" alt="" src="https://www.facebook.com/tr?id=${pixelId}&ev=PageView&noscript=1"/>`,
        }}
      />
    </>
  );
}
