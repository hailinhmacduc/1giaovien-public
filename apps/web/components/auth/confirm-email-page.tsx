"use client";

import React, { useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { createBrowserSupabase } from "../../lib/supabase/client.js";
import { safeAuthRedirect } from "../../lib/auth/safe-redirect.js";

const DEFAULT_AUTH_REDIRECT = "/dashboard";

function appOrigin(): string {
  return typeof window !== "undefined" ? window.location.origin : (process.env.NEXT_PUBLIC_SITE_URL ?? "https://1giaovien.example").replace(/\/+$/, "");
}

function clearAuthPayload(next: string): void {
  window.history.replaceState(window.history.state, "", `${window.location.pathname}?next=${encodeURIComponent(next)}`);
}

function navigateTo(router: ReturnType<typeof useRouter>, destination: string): void {
  if (destination.startsWith("http://") || destination.startsWith("https://")) {
    window.location.assign(destination);
  } else {
    router.replace(destination);
  }
}

export default function ConfirmEmailPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const next = safeAuthRedirect(searchParams.get("next"), appOrigin(), process.env.NEXT_PUBLIC_STORE_ORIGIN, DEFAULT_AUTH_REDIRECT);

  useEffect(() => {
    let cancelled = false;

    async function confirmEmail() {
      const url = new URL(window.location.href);
      const fragment = new URLSearchParams(url.hash.replace(/^#/, ""));
      const accessToken = fragment.get("access_token");
      const refreshToken = fragment.get("refresh_token");
      const errorCode = fragment.get("error_code");
      const code = url.searchParams.get("code");

      // Remove bearer tokens and one-time codes before any async work. This
      // prevents accidental leakage through history, screenshots, or referrer
      // headers while preserving the safe post-auth destination.
      clearAuthPayload(next);

      if (errorCode === "otp_expired") {
        navigateTo(router, "/login?error=email_confirmation_expired");
        return;
      }

      const supabase = createBrowserSupabase();
      const result = accessToken && refreshToken
        ? await supabase.auth.setSession({ access_token: accessToken, refresh_token: refreshToken })
        : code
          ? await supabase.auth.exchangeCodeForSession(code)
          : { data: { user: null }, error: new Error("Missing confirmation payload") };

      if (cancelled) return;
      if (result.error || !result.data.user) {
        navigateTo(router, "/login?error=email_confirmation_failed");
        return;
      }

      navigateTo(router, next);
      router.refresh();
    }

    void confirmEmail().catch(() => {
      if (!cancelled) navigateTo(router, "/login?error=email_confirmation_failed");
    });

    return () => {
      cancelled = true;
    };
  }, [next, router]);

  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas-100 px-6 text-center">
      <div className="rounded-2xl border border-soft bg-canvas-50 px-8 py-10 shadow-soft">
        <p className="text-sm font-semibold text-brand-600">1GIAOVIEN</p>
        <h1 className="mt-3 font-display text-2xl font-bold text-ink-900">Đang xác minh email…</h1>
        <p className="mt-2 text-sm text-ink-500">Vui lòng chờ trong giây lát.</p>
      </div>
    </main>
  );
}
