"use client";

import React, { Suspense, useEffect } from "react";
import Script from "next/script";
import { usePathname, useSearchParams } from "next/navigation";

declare global {
  interface Window {
    gtag?: (...args: unknown[]) => void;
    dataLayer?: unknown[];
  }
}

/**
 * Admin console nằm dưới cùng root layout với app giáo viên, nên nếu không
 * loại trừ thì mọi thao tác quản trị sẽ chảy vào property đo người dùng thật.
 */
export function isTrackedPath(pathname: string | null): boolean {
  if (!pathname) return false;
  return !pathname.startsWith("/admin");
}

function PageViewReporter({ measurementId }: { measurementId: string }): null {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  useEffect(() => {
    if (!isTrackedPath(pathname)) return;
    const query = searchParams?.toString() ?? "";
    window.gtag?.("event", "page_view", {
      send_to: measurementId,
      page_path: query ? `${pathname}?${query}` : pathname,
      page_location: window.location.href,
      page_title: document.title,
    });
  }, [measurementId, pathname, searchParams]);
  return null;
}

export function GoogleAnalytics({ measurementId }: { measurementId: string | null }): JSX.Element | null {
  const pathname = usePathname();
  if (!measurementId || !isTrackedPath(pathname)) return null;
  return (
    <>
      <Script src={`https://www.googletagmanager.com/gtag/js?id=${measurementId}`} strategy="afterInteractive" />
      <Script id="ga4-init" strategy="afterInteractive">
        {`window.dataLayer=window.dataLayer||[];function gtag(){window.dataLayer.push(arguments)}window.gtag=gtag;gtag('js',new Date());gtag('config','${measurementId}',{anonymize_ip:true,allow_google_signals:false,allow_ad_personalization_signals:false,send_page_view:false});`}
      </Script>
      {/* useSearchParams không bọc Suspense sẽ ép cả cây render động. */}
      <Suspense fallback={null}>
        <PageViewReporter measurementId={measurementId} />
      </Suspense>
    </>
  );
}
