"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { invalidateHomeroomClasses } from "../../lib/client-data/invalidation.js";
import { Sparkles } from "../ui/icons.js";
import { Button } from "../ui/button.js";

/**
 * One-click "Tạo lớp mẫu": creates a fully-populated demo class in the user's
 * workspace so they can immediately see every screen working like the mockups.
 * The result is real, editable data (they can archive it).
 */
export function SampleClassButton({ variant = "secondary" }: { variant?: "primary" | "secondary" }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/homeroom/sample-class", { method: "POST" });
      if (!res.ok) throw new Error("fail");
      const { id } = await res.json();
      await invalidateHomeroomClasses(queryClient);
      router.push(`/so-chu-nhiem/${id}/tong-quan`);
    } catch {
      setError("Không tạo được lớp mẫu. Vui lòng thử lại.");
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col items-center gap-1">
      <Button variant={variant} onClick={create} disabled={busy}>
        <Sparkles className="h-4 w-4" aria-hidden="true" /> {busy ? "Đang tạo lớp mẫu…" : "Tạo lớp mẫu"}
      </Button>
      {error ? <span className="text-xs text-rose-600" role="alert">{error}</span> : null}
    </div>
  );
}
