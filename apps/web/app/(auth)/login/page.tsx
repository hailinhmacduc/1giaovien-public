import { Suspense } from "react";
import LoginPage from "../../../components/auth/login-page.js";

export default function LoginRoute() {
  return (
    <Suspense fallback={<main className="min-h-screen bg-canvas-100" aria-label="Đang tải trang đăng nhập" />}>
      <LoginPage />
    </Suspense>
  );
}
