"use client";

import Image from "next/image";
import Link from "next/link";
import React, { useState, type FormEvent } from "react";
import { ArrowLeft, Eye, ShieldCheck } from "../ui/icons.js";
import { createBrowserSupabase } from "../../lib/supabase/client.js";

export default function UpdatePasswordPage() {
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setInfo(null);
    if (password.length < 8) {
      setError("Mật khẩu cần có ít nhất 8 ký tự.");
      return;
    }
    if (password !== confirmation) {
      setError("Mật khẩu xác nhận chưa khớp.");
      return;
    }

    setLoading(true);
    const { error: updateError } = await createBrowserSupabase().auth.updateUser({ password });
    setLoading(false);
    if (updateError) {
      setError("Link khôi phục đã hết hạn hoặc không hợp lệ. Vui lòng yêu cầu link mới.");
      return;
    }
    setInfo("Mật khẩu đã được cập nhật. Bạn có thể đăng nhập lại ngay bây giờ.");
    setPassword("");
    setConfirmation("");
  }

  return (
    <main className="min-h-screen bg-canvas-100 px-4 py-8 sm:px-8 sm:py-12">
      <div className="mx-auto flex min-h-[calc(100vh-4rem)] w-full max-w-[31rem] flex-col justify-center">
        <Link href="/login" aria-label="Về trang đăng nhập" className="mx-auto rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">
          <Image src="/logo-1giaovien.png" alt="1giaovien" width={1122} height={325} priority className="h-10 w-auto" />
        </Link>
        <section className="mt-8 rounded-2xl border border-soft bg-canvas-50 px-5 py-7 shadow-soft sm:px-10 sm:py-10">
          <div className="text-center">
            <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-50 text-brand-600"><ShieldCheck className="h-6 w-6" aria-hidden="true" /></span>
            <h1 className="mt-5 font-display text-3xl font-bold tracking-[-0.02em] text-ink-900">Tạo mật khẩu mới</h1>
            <p className="mt-3 text-sm leading-6 text-ink-500">Chọn một mật khẩu mạnh để tiếp tục sử dụng 1giaovien.</p>
          </div>

          <form onSubmit={handleSubmit} className="mt-8 flex flex-col gap-5">
            <PasswordField label="Mật khẩu mới" value={password} onChange={setPassword} showPassword={showPassword} onToggle={() => setShowPassword((current) => !current)} placeholder="Ít nhất 8 ký tự" />
            <PasswordField label="Nhập lại mật khẩu" value={confirmation} onChange={setConfirmation} showPassword={showPassword} onToggle={() => setShowPassword((current) => !current)} placeholder="Nhập lại mật khẩu mới" />
            {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm leading-5 text-red-700">{error}</p> : null}
            {info ? <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm leading-5 text-emerald-700">{info}</p> : null}
            <button type="submit" disabled={loading} className="inline-flex h-12 w-full items-center justify-center rounded-lg bg-brand-500 px-4 text-sm font-semibold text-white transition hover:bg-brand-600 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60">{loading ? "Đang cập nhật..." : "Cập nhật mật khẩu"}</button>
          </form>
          <Link href="/login" className="mx-auto mt-7 inline-flex items-center justify-center gap-2 text-sm font-semibold text-brand-600 transition hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"><ArrowLeft className="h-4 w-4" aria-hidden="true" /> Quay lại đăng nhập</Link>
        </section>
      </div>
    </main>
  );
}

function PasswordField({ label, value, onChange, showPassword, onToggle, placeholder }: { label: string; value: string; onChange: (value: string) => void; showPassword: boolean; onToggle: () => void; placeholder: string }) {
  return (
    <label className="flex flex-col gap-2 text-sm font-semibold text-ink-700">
      {label}
      <span className="relative">
        <ShieldCheck className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-ink-500" aria-hidden="true" />
        <input aria-label={label} type={showPassword ? "text" : "password"} required minLength={8} autoComplete="new-password" value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} className="h-12 w-full rounded-lg border border-canvas-300 bg-canvas-50 pl-11 pr-12 text-sm font-normal text-ink-900 outline-none transition placeholder:text-ink-500 focus:border-brand-500 focus:ring-2 focus:ring-brand-100" />
        <button type="button" aria-label={showPassword ? "Ẩn mật khẩu" : "Hiện mật khẩu"} onClick={onToggle} className="absolute right-2 top-1/2 inline-flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-ink-500 transition hover:bg-brand-50 hover:text-brand-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"><Eye className="h-5 w-5" aria-hidden="true" /></button>
      </span>
    </label>
  );
}
