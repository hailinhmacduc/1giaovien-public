"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import React, { useEffect, useRef, useState, type FormEvent } from "react";
import {
  Bot,
  ClipboardList,
  Eye,
  GoogleLogo,
  Mail,
  Presentation,
  ShieldCheck,
  Users,
} from "../ui/icons.js";
import { createBrowserSupabase } from "../../lib/supabase/client.js";
import { safeAuthRedirect } from "../../lib/auth/safe-redirect.js";

type AuthMode = "sign-in" | "sign-up";

function friendlyAuthError(message: string, mode: AuthMode): string {
  const normalized = message.toLowerCase();
  if (normalized.includes("unsupported provider") || normalized.includes("provider is not enabled")) {
    return "Google chưa được bật trên máy chủ. Vui lòng thử lại sau.";
  }
  if (normalized.includes("invalid login credentials")) return "Email hoặc mật khẩu chưa đúng.";
  if (normalized.includes("email not confirmed")) return "Vui lòng xác nhận email trước khi đăng nhập.";
  if (normalized.includes("user already registered") || normalized.includes("already been registered")) {
    return "Email này đã được đăng ký. Hãy đăng nhập hoặc dùng email khác.";
  }
  if (normalized.includes("password") && normalized.includes("weak")) return "Mật khẩu cần có ít nhất 8 ký tự.";
  return mode === "sign-up" ? "Không thể tạo tài khoản lúc này. Vui lòng thử lại." : "Không thể đăng nhập lúc này. Vui lòng thử lại.";
}

function appOrigin(): string {
  return typeof window !== "undefined" ? window.location.origin : (process.env.NEXT_PUBLIC_SITE_URL ?? "https://1giaovien.example").replace(/\/+$/, "");
}

function postAuthDestination(): string {
  try {
    return window.sessionStorage.getItem("1giaovien.pricing.checkout-selection") ? "/pricing?resume=1" : "/dashboard";
  } catch {
    return "/dashboard";
  }
}

function navigateTo(router: ReturnType<typeof useRouter>, destination: string): void {
  if (destination.startsWith("http://") || destination.startsWith("https://")) {
    window.location.assign(destination);
  } else {
    router.push(destination);
    router.refresh();
  }
}

export default function LoginPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const callbackError = searchParams.get("error");
  // Trang chủ công khai gửi khách sang đây bằng `/login?mode=sign-up` khi họ
  // bấm "Dùng thử miễn phí", nên form phải mở sẵn ở tab tạo tài khoản.
  const [mode, setMode] = useState<AuthMode>(searchParams.get("mode") === "sign-up" ? "sign-up" : "sign-in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const googleRequestInFlight = useRef(false);
  const rawNext = searchParams.get("next");
  const next = rawNext
    ? safeAuthRedirect(rawNext, appOrigin(), process.env.NEXT_PUBLIC_STORE_ORIGIN)
    : postAuthDestination();

  useEffect(() => {
    if (callbackError === "auth_callback_failed") {
      setError("Phiên xác thực đã hết hạn. Vui lòng thử lại.");
    } else if (callbackError === "google_auth_cancelled") {
      setError("Đăng nhập Google đã bị hủy. Vui lòng thử lại nếu muốn tiếp tục.");
    } else if (callbackError === "google_auth_failed") {
      setError("Google không thể hoàn tất đăng nhập lúc này. Vui lòng thử lại.");
    } else if (callbackError === "email_confirmation_expired") {
      setError("Liên kết xác minh đã hết hạn hoặc đã được sử dụng. Vui lòng đăng ký lại để nhận email mới.");
    } else if (callbackError === "email_confirmation_failed") {
      setError("Không thể xác minh email. Vui lòng yêu cầu gửi lại email xác minh.");
    } else if (callbackError) {
      setError("Không thể hoàn tất đăng nhập Google.");
    }
  }, [callbackError]);

  useEffect(() => {
    const fragment = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const errorCode = fragment.get("error_code");
    const error = fragment.get("error");
    if (!errorCode && !error) return;

    setError(errorCode === "otp_expired" || error === "access_denied"
      ? "Liên kết xác minh đã hết hạn hoặc đã được sử dụng. Vui lòng đăng ký lại để nhận email mới."
      : "Không thể xác minh email. Vui lòng yêu cầu gửi lại email xác minh.");
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}`);
  }, []);

  function switchMode(nextMode: AuthMode) {
    setMode(nextMode);
    setError(null);
    setInfo(null);
    setPassword("");
  }

  async function handleGoogleSignIn() {
    // Keep a synchronous guard in addition to the disabled state. React may
    // receive two pointer events before the loading render commits, and two
    // PKCE starts in one tab would otherwise compete for the verifier.
    if (googleRequestInFlight.current) return;
    googleRequestInFlight.current = true;
    setError(null);
    setInfo(null);
    setGoogleLoading(true);
    const supabase = createBrowserSupabase();
    const { error: oauthError } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}` },
    });
    if (oauthError) {
      googleRequestInFlight.current = false;
      setGoogleLoading(false);
      setError(friendlyAuthError(oauthError.message, mode));
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setInfo(null);
    setLoading(true);
    const supabase = createBrowserSupabase();
    const normalizedEmail = email.trim();

    if (mode === "sign-up") {
      const { data: signUpData, error: signUpError } = await supabase.auth.signUp({
        email: normalizedEmail,
        password,
        options: { emailRedirectTo: `${window.location.origin}/auth/confirm?next=${encodeURIComponent(next)}` },
      });
      setLoading(false);
      if (signUpError) {
        setError(friendlyAuthError(signUpError.message, mode));
        return;
      }
      if (signUpData?.session) {
        navigateTo(router, next);
        return;
      }
      setInfo("Tài khoản đã được tạo. Vui lòng kiểm tra hộp thư (kể cả mục Spam) để xác minh email trước khi đăng nhập.");
      return;
    }

    const { data: signInData, error: signInError } = await supabase.auth.signInWithPassword({ email: normalizedEmail, password });
    setLoading(false);
    if (signInError) {
      setError(friendlyAuthError(signInError.message, mode));
      return;
    }

    const { data: panelRole, error: roleLookupError } = signInData?.user
      ? await supabase
          .from("platform_user_roles")
          .select("role")
          .eq("user_id", signInData.user.id)
          .in("role", ["content_admin", "content_reviewer"])
          .limit(1)
          .maybeSingle()
      : { data: null, error: null };
    if (roleLookupError) {
      setError("Không thể kiểm tra quyền truy cập. Vui lòng thử lại.");
      return;
    }

    if (panelRole) {
      const adminDestination = rawNext?.startsWith("/admin") ? (safeAuthRedirect(rawNext, appOrigin(), process.env.NEXT_PUBLIC_STORE_ORIGIN) ?? "/admin") : "/admin";
      router.push(adminDestination);
    } else {
      // Non-admins should not be dropped into /admin just because `next` says so.
      navigateTo(router, next.startsWith("/admin") ? postAuthDestination() : next);
    }
  }

  const isBusy = loading || googleLoading;

  return (
    <main data-testid="login-page" className="login-page">
      <section data-testid="login-hero" className="login-hero">
        <Image src="/login-motifs/trong-dong.png" alt="" width={1254} height={1254} className="login-motif login-motif-drum" aria-hidden="true" />
        <Image src="/login-motifs/chim-lac-line.png" alt="" width={2018} height={1113} className="login-motif login-motif-bird" aria-hidden="true" />
        <Image src="/login-motifs/hoa-sen-may.png" alt="" width={1254} height={1254} className="login-motif login-motif-lotus" aria-hidden="true" />

        <div className="login-hero-shell">
          <header className="login-hero-header">
            <Image
              src="/logo-1giaovien.png"
              alt="1giaovien"
              width={1122}
              height={325}
              priority
              className="login-hero-logo"
            />
            <Link href="/pricing" className="login-mobile-pricing">Xem gói cước</Link>
          </header>

          <div className="login-hero-content">
            <div className="login-copy">
              <h1>Soạn dạy nhẹ nhàng hơn mỗi ngày</h1>
              <p className="login-copy-statement">1 công cụ cho mọi công việc dạy học!</p>
              <p className="login-copy-description">Soạn giáo án, tạo slide bài giảng, đề kiểm tra, phiếu bài tập và quản lý học liệu – tất cả trong 1 nền tảng.</p>
            </div>

            <div className="login-visual">
              <div className="login-visual-art">
                <Image
                  src="/login-illustration-vietnamese.png"
                  alt="Minh họa laptop với bài giảng, sách giáo án, cốc bút, nón lá và ghi chú việc hôm nay"
                  fill
                  sizes="(max-width: 1199px) 82vw, 49vw"
                  priority
                  className="login-visual-image"
                />
              </div>
              <div className="login-feature-row">
                <FeatureCard icon={<Bot className="h-6 w-6" aria-hidden="true" />} title="Soạn giáo án bằng AI" description="Nhanh chóng, thông minh" tone="indigo" />
                <FeatureCard icon={<Presentation className="h-6 w-6" aria-hidden="true" />} title="Tạo slide bài giảng" description="Đẹp mắt, chuyên nghiệp" tone="orange" />
                <FeatureCard icon={<ClipboardList className="h-6 w-6" aria-hidden="true" />} title="Tạo đề & phiếu học tập" description="Đa dạng, dễ tuỳ chỉnh" tone="green" />
              </div>
            </div>
          </div>

          <div className="login-values">
            <ValueProp icon={<ShieldCheck className="h-5 w-5" aria-hidden="true" />} title="Dành riêng cho giáo viên" description="Hiểu thầy cô, hỗ trợ đúng nhu cầu giảng dạy thực tế." />
            <ValueProp icon={<Users className="h-5 w-5" aria-hidden="true" />} title="Đồng bộ mọi công việc dạy học" description="Lưu trữ an toàn, truy cập mọi lúc, mọi nơi trên mọi thiết bị." />
          </div>
        </div>
      </section>

      <section className="login-auth-panel">
        <Image src="/login-motifs/trong-dong.png" alt="" width={1254} height={1254} className="login-auth-motif login-auth-motif-drum" aria-hidden="true" />
        <Image src="/login-motifs/hoa-sen-may.png" alt="" width={1254} height={1254} className="login-auth-motif login-auth-motif-lotus" aria-hidden="true" />
        <Image src="/login-motifs/chim-lac-line.png" alt="" width={2018} height={1113} className="login-auth-motif login-auth-motif-bird" aria-hidden="true" />
        <div className="login-auth-content">
          <div data-testid="login-card" className="login-card">
            <div className="login-card-header text-center">
              <div className="login-card-mark mx-auto flex h-14 w-14 items-center justify-center rounded-full border border-[#edf1f8] bg-white shadow-[0_4px_14px_rgba(32,75,168,0.08)]">
                <Image src="/logo-1giaovien-mark.png" alt="" width={54} height={54} className="h-10 w-10 object-contain" />
              </div>
              <h2 className="mt-5 font-display text-[1.8rem] font-bold leading-tight tracking-[-0.03em] text-ink-900 sm:text-[2.1rem]">{mode === "sign-in" ? "Chào mừng thầy cô trở lại" : "Tạo tài khoản miễn phí"}</h2>
              <p className="mx-auto mt-3 max-w-[30rem] text-sm leading-6 text-ink-500 sm:text-base">{mode === "sign-in" ? "Đăng nhập để tiếp tục soạn giáo án, tạo slide và quản lý học liệu cùng 1giaovien." : "Bắt đầu tạo giáo án chỉ trong vài phút."}</p>
            </div>

            <button type="button" onClick={() => void handleGoogleSignIn()} disabled={isBusy} className="login-google-button mt-7 inline-flex h-[3.25rem] w-full items-center justify-center gap-3 rounded-[0.65rem] border border-[#dfe4ec] bg-white px-4 text-sm font-semibold text-ink-900 transition hover:border-brand-300 hover:bg-brand-50 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:cursor-not-allowed disabled:opacity-60">
              <GoogleLogo className="h-5 w-5 text-[#4285f4]" aria-hidden="true" />
              {googleLoading ? "Đang chuyển sang Google..." : "Tiếp tục với Google"}
            </button>

            <div className="login-divider my-6 flex items-center gap-3 text-xs text-ink-500 sm:my-7"><span className="h-px flex-1 bg-[#e9edf3]" /><span className="whitespace-nowrap">hoặc tiếp tục với email</span><span className="h-px flex-1 bg-[#e9edf3]" /></div>

            <form onSubmit={handleSubmit} className="login-form flex flex-col gap-5">
              <label className="login-field flex flex-col gap-2 text-sm font-semibold text-ink-700">
                Email
                <span className="relative">
                  <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-[#9aa4b5]" aria-hidden="true" />
                  <input type="email" required autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="Nhập email của bạn" className="h-[3.25rem] w-full rounded-[0.65rem] border border-[#dfe4ec] bg-white pl-11 pr-3 text-base font-normal text-ink-900 outline-none transition placeholder:text-[#a0a8b8] focus:border-brand-500 focus:ring-2 focus:ring-brand-100 sm:text-sm" />
                </span>
              </label>

              <label className="login-field flex flex-col gap-2 text-sm font-semibold text-ink-700">
                Mật khẩu
                <span className="relative">
                  <ShieldCheck className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-[#9aa4b5]" aria-hidden="true" />
                  <input aria-label="Mật khẩu" type={showPassword ? "text" : "password"} required minLength={mode === "sign-up" ? 8 : 6} autoComplete={mode === "sign-up" ? "new-password" : "current-password"} value={password} onChange={(event) => setPassword(event.target.value)} placeholder={mode === "sign-up" ? "Ít nhất 8 ký tự" : "Nhập mật khẩu của bạn"} className="h-[3.25rem] w-full rounded-[0.65rem] border border-[#dfe4ec] bg-white pl-11 pr-12 text-base font-normal text-ink-900 outline-none transition placeholder:text-[#a0a8b8] focus:border-brand-500 focus:ring-2 focus:ring-brand-100 sm:text-sm" />
                  <button type="button" aria-label={showPassword ? "Ẩn mật khẩu" : "Hiện mật khẩu"} onClick={() => setShowPassword((current) => !current)} className="absolute right-2 top-1/2 inline-flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-md text-[#8692a7] transition hover:bg-brand-50 hover:text-brand-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"><Eye className="h-5 w-5" aria-hidden="true" /></button>
                </span>
              </label>

              {mode === "sign-in" ? <div className="-mt-2 flex justify-end"><Link href="/forgot-password" className="text-sm font-semibold text-brand-600 transition hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">Quên mật khẩu?</Link></div> : null}

              {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm leading-5 text-red-700">{error}</p> : null}
              {info ? <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm leading-5 text-emerald-700">{info}</p> : null}

              <button type="submit" disabled={isBusy} className="inline-flex h-[3.25rem] w-full items-center justify-center rounded-[0.65rem] bg-brand-500 px-4 text-sm font-semibold text-white transition hover:bg-brand-600 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60">
                {loading ? (mode === "sign-in" ? "Đang đăng nhập..." : "Đang tạo tài khoản...") : mode === "sign-in" ? "Đăng nhập" : "Tạo tài khoản"}
              </button>
            </form>

            <p className="login-footer mt-6 text-center text-sm text-ink-700 sm:mt-7">
              {mode === "sign-in" ? "Chưa có tài khoản?" : "Đã có tài khoản?"}{" "}
              <button type="button" onClick={() => switchMode(mode === "sign-in" ? "sign-up" : "sign-in")} className="font-semibold text-brand-600 transition hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">
                {mode === "sign-in" ? "Đăng ký miễn phí" : "Đăng nhập"}
              </button>
            </p>
          </div>
          <div data-testid="login-security-note" className="mt-5 flex items-center justify-center gap-2 text-xs text-ink-500"><ShieldCheck className="h-5 w-5 text-[#7e899d]" aria-hidden="true" /> Tài khoản được bảo vệ an toàn</div>
        </div>
      </section>
    </main>
  );
}

function FeatureCard({ icon, title, description, tone }: { icon: React.ReactNode; title: string; description: string; tone: "indigo" | "orange" | "green" }) {
  const toneClasses = {
    indigo: "bg-[#f0efff] text-[#625ce8]",
    orange: "bg-[#fff0e6] text-[#ef843f]",
    green: "bg-[#e8f8ef] text-[#36a36f]",
  } as const;
  return <div className="flex min-h-[5.5rem] items-center gap-3 rounded-2xl bg-white px-3.5 py-3 text-ink-900 shadow-[0_8px_18px_rgba(14,43,125,0.1)] lg:px-4"><span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${toneClasses[tone]}`}>{icon}</span><span className="min-w-0"><span className="block text-sm font-bold leading-5 sm:text-[0.95rem]">{title}</span><span className="mt-1 block text-xs leading-4 text-ink-500">{description}</span></span></div>;
}

function ValueProp({ icon, title, description }: { icon: React.ReactNode; title: string; description: string }) {
  return <div className="flex items-start gap-3"><span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/15 text-white">{icon}</span><span className="login-value-copy"><span className="login-value-title block text-sm font-bold sm:text-base">{title}</span><span className="login-value-description mt-1 block max-w-[18rem] text-xs leading-5 text-white/75 sm:text-sm">{description}</span></span></div>;
}
