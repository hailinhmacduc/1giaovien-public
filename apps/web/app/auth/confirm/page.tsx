import { Suspense } from "react";
import ConfirmEmailPage from "../../../components/auth/confirm-email-page.js";

export default function ConfirmRoute() {
  return (
    <Suspense fallback={<main className="flex min-h-screen items-center justify-center bg-canvas-100" aria-label="Đang xác minh email" />}>
      <ConfirmEmailPage />
    </Suspense>
  );
}
