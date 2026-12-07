import type { Metadata } from "next";
import { Suspense } from "react";
import AdminLoginPage from "../../../components/auth/admin-login-page.js";

export const metadata: Metadata = {
  title: "Admin Login | 1giaovien",
  description: "Đăng nhập khu vực quản trị 1giaovien.",
};

export default function AdminLoginRoute(): JSX.Element {
  return (
    <Suspense fallback={<main className="min-h-screen bg-[#0d1627]" aria-label="Đang tải đăng nhập Admin" />}>
      <AdminLoginPage />
    </Suspense>
  );
}
