"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import React, { useState, type FormEvent } from "react";
import { Eye, Mail, ShieldCheck } from "../ui/icons.js";
import { createBrowserSupabase } from "../../lib/supabase/client.js";

function isAdminDestination(value: string | null): value is string {
  return value === "/admin" || value?.startsWith("/admin/") === true;
}

export default function AdminLoginPage(): JSX.Element {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setLoading(true);

    const supabase = createBrowserSupabase();
    const { data: signInData, error: signInError } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });

    if (signInError || !signInData.user) {
      setLoading(false);
      setError("Email hoặc mật khẩu chưa đúng.");
      return;
    }

    const { data: panelRole, error: roleLookupError } = await supabase
      .from("platform_user_roles")
      .select("role")
      .eq("user_id", signInData.user.id)
      .in("role", ["content_admin", "content_reviewer"])
      .limit(1)
      .maybeSingle();

    if (roleLookupError) {
      await supabase.auth.signOut();
      setLoading(false);
      setError("Không thể kiểm tra quyền Admin. Vui lòng thử lại.");
      return;
    }

    if (!panelRole) {
      await supabase.auth.signOut();
      setLoading(false);
      setError("Tài khoản này không có quyền truy cập Admin.");
      return;
    }

    router.push(isAdminDestination(searchParams.get("next")) ? searchParams.get("next")! : "/admin");
    router.refresh();
  }

  return (
    <main className="min-h-screen bg-[#0d1627] px-4 py-6 text-white sm:px-6 sm:py-10">
      <div className="mx-auto flex min-h-[calc(100vh-3rem)] w-full max-w-6xl flex-col">
        <header className="flex items-center justify-between gap-4">
          <Link href="/admin/login" className="inline-flex items-center gap-3" aria-label="Admin Console">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/10 ring-1 ring-white/15">
              <ShieldCheck className="h-5 w-5 text-cyan-300" aria-hidden="true" />
            </span>
            <span>
              <span className="block text-sm font-semibold tracking-[0.18em] text-cyan-200">1GIAOVIEN</span>
              <span className="block text-xs text-white/55">Admin Console</span>
            </span>
          </Link>
          <Link href="/login" className="text-sm font-semibold text-white/65 transition hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300">
            Đăng nhập phần mềm
          </Link>
        </header>

        <div className="grid flex-1 items-center gap-10 py-12 lg:grid-cols-[1fr_28rem] lg:gap-20">
          <section className="max-w-xl">
            <p className="text-xs font-bold uppercase tracking-[0.28em] text-cyan-300">KHU VỰC BẢO MẬT</p>
            <h1 className="mt-5 font-display text-4xl font-bold leading-tight tracking-[-0.03em] sm:text-6xl">Điều hành 1giaovien từ một nơi.</h1>
            <p className="mt-6 max-w-lg text-base leading-7 text-white/65 sm:text-lg">Theo dõi tài khoản, traffic và quota AI trong không gian dành riêng cho quản trị và kiểm duyệt.</p>
            <div className="mt-10 grid gap-3 text-sm text-white/75 sm:grid-cols-2">
              <AdminTrustPoint title="Phân quyền chặt chẽ" description="Kiểm tra quyền trước khi mở dashboard." />
              <AdminTrustPoint title="Dữ liệu production" description="Số liệu lấy trực tiếp từ hệ thống thật." />
            </div>
          </section>

          <section className="rounded-3xl border border-white/10 bg-white px-5 py-7 text-[#101b2f] shadow-2xl shadow-black/20 sm:px-8 sm:py-9">
            <div className="mb-8 flex items-center gap-3">
              <Image src="/logo-1giaovien.png" alt="1giaovien" width={1122} height={325} priority className="h-8 w-auto" />
              <span className="h-5 w-px bg-[#d8e1ed]" />
              <span className="text-xs font-bold uppercase tracking-[0.18em] text-[#4f6684]">Admin</span>
            </div>
            <div>
              <h2 className="font-display text-3xl font-bold tracking-[-0.025em]">Đăng nhập Admin Console</h2>
              <p className="mt-3 text-sm leading-6 text-[#607089]">Khu vực riêng cho Quản trị viên và Kiểm duyệt viên.</p>
            </div>

            <form onSubmit={handleSubmit} className="mt-8 flex flex-col gap-5">
              <label className="flex flex-col gap-2 text-sm font-semibold text-[#263a55]">
                Email quản trị
                <span className="relative">
                  <Mail className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-[#7b8da5]" aria-hidden="true" />
                  <input aria-label="Email quản trị" type="email" required autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="admin@example.test" className="h-12 w-full rounded-xl border border-[#d7e0eb] bg-white pl-11 pr-3 text-sm font-normal text-[#101b2f] outline-none transition placeholder:text-[#94a3b8] focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100" />
                </span>
              </label>

              <label className="flex flex-col gap-2 text-sm font-semibold text-[#263a55]">
                Mật khẩu quản trị
                <span className="relative">
                  <ShieldCheck className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-[#7b8da5]" aria-hidden="true" />
                  <input aria-label="Mật khẩu quản trị" type={showPassword ? "text" : "password"} required autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Nhập mật khẩu quản trị" className="h-12 w-full rounded-xl border border-[#d7e0eb] bg-white pl-11 pr-12 text-sm font-normal text-[#101b2f] outline-none transition placeholder:text-[#94a3b8] focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100" />
                  <button type="button" aria-label={showPassword ? "Ẩn mật khẩu" : "Hiện mật khẩu"} onClick={() => setShowPassword((current) => !current)} className="absolute right-2 top-1/2 inline-flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-[#7b8da5] transition hover:bg-[#eff7fb] hover:text-[#0e7490] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"><Eye className="h-5 w-5" aria-hidden="true" /></button>
                </span>
              </label>

              {error ? <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-sm leading-5 text-red-700">{error}</p> : null}

              <button type="submit" disabled={loading} className="inline-flex h-12 w-full items-center justify-center rounded-xl bg-[#0e7490] px-4 text-sm font-bold text-white transition hover:bg-[#155e75] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60">
                {loading ? "Đang xác thực Admin..." : "Đăng nhập Admin"}
              </button>
            </form>

            <p className="mt-6 text-center text-xs leading-5 text-[#7b8da5]">Phiên đăng nhập được bảo vệ bằng Supabase Auth và vai trò lưu trong cơ sở dữ liệu.</p>
          </section>
        </div>

        <footer className="text-xs text-white/40">Chỉ dành cho nhân sự quản trị được ủy quyền · 1giaovien.example</footer>
      </div>
    </main>
  );
}

function AdminTrustPoint({ title, description }: { title: string; description: string }) {
  return (
    <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
      <p className="font-semibold text-white">{title}</p>
      <p className="mt-1 leading-5 text-white/50">{description}</p>
    </div>
  );
}
