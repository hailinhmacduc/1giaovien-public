"use client";

import Image from "next/image";
import Link from "next/link";
import React, { useState, type FormEvent } from "react";
import { ArrowLeft, Mail, ShieldCheck } from "../ui/icons.js";
import { createBrowserSupabase } from "../../lib/supabase/client.js";

function friendlyResetError(message: string): string {
  const normalized = message.toLowerCase();
  if (normalized.includes("rate limit")) return "Bạn thao tác hơi nhanh. Vui lòng thử lại sau ít phút.";
  if (normalized.includes("invalid") || normalized.includes("email")) return "Email chưa hợp lệ hoặc chưa sẵn sàng để khôi phục.";
  return "Không thể gửi email lúc này. Vui lòng thử lại.";
}

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError(null);
    setInfo(null);

    const { error: resetError } = await createBrowserSupabase().auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${window.location.origin}/auth/update-password`,
    });
    setLoading(false);

    if (resetError) {
      setError(friendlyResetError(resetError.message));
      return;
    }
    setInfo("Đã gửi link đặt lại mật khẩu. Hãy kiểm tra hộp thư của bạn.");
  }

  return (
    <main className="min-h-screen bg-canvas-100 px-4 py-8 sm:px-8 sm:py-12">
      <div className="mx-auto flex min-h-[calc(100vh-4rem)] w-full max-w-[31rem] flex-col justify-center">
        <Link href="/login" aria-label="Về trang đăng nhập" className="mx-auto rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">
          <Image src="/logo-1giaovien.png" alt="1giaovien" width={1122} height={325} priority className="h-10 w-auto" />
        </Link>

        <section className="mt-8 rounded-2xl border border-soft bg-canvas-50 px-5 py-7 shadow-soft sm:px-10 sm:py-10">
          <div className="text-center">
            <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-50 text-brand-600"><Mail className="h-6 w-6" aria-hidden="true" /></span>
            <h1 className="mt-5 font-display text-3xl font-bold tracking-[-0.02em] text-ink-900">Đặt lại mật khẩu</h1>
            <p className="mx-auto mt-3 max-w-sm text-sm leading-6 text-ink-500">Nhập email đã đăng ký, chúng tôi sẽ gửi cho bạn một đường link an toàn.</p>
          </div>

          <form onSubmit={handleSubmit} className="mt-8 flex flex-col gap-5">
            <label className="flex flex-col gap-2 text-sm font-semibold text-ink-700">
              Email
              <span className="relative">
                <Mail className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-ink-500" aria-hidden="true" />
                <input type="email" required autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="Nhập email của bạn" className="h-12 w-full rounded-lg border border-canvas-300 bg-canvas-50 pl-11 pr-3 text-sm font-normal text-ink-900 outline-none transition placeholder:text-ink-500 focus:border-brand-500 focus:ring-2 focus:ring-brand-100" />
              </span>
            </label>

            {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm leading-5 text-red-700">{error}</p> : null}
            {info ? <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm leading-5 text-emerald-700">{info}</p> : null}

            <button type="submit" disabled={loading} className="inline-flex h-12 w-full items-center justify-center rounded-lg bg-brand-500 px-4 text-sm font-semibold text-white transition hover:bg-brand-600 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60">{loading ? "Đang gửi email..." : "Gửi link đặt lại mật khẩu"}</button>
          </form>

          <Link href="/login" className="mx-auto mt-7 inline-flex items-center justify-center gap-2 text-sm font-semibold text-brand-600 transition hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"><ArrowLeft className="h-4 w-4" aria-hidden="true" /> Quay lại đăng nhập</Link>
        </section>

        <p className="mt-5 flex items-center justify-center gap-2 text-xs text-ink-500"><ShieldCheck className="h-4 w-4 text-emerald-600" aria-hidden="true" /> Link khôi phục được bảo vệ bằng Supabase Auth</p>
      </div>
    </main>
  );
}
