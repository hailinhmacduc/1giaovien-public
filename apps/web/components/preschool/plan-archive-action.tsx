"use client";
import React, { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { PreschoolPlan } from "../../lib/preschool/plans.js";
import { RotateCcw } from "../ui/icons.js";

export function PlanArchiveAction({ plan }: { plan: PreschoolPlan }) {
  const cache = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const archived = plan.archived;
  async function toggle() {
    if (!archived && !window.confirm("Lưu trữ kế hoạch này? Bạn có thể khôi phục sau.")) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/preschool/plans/${plan.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ revision: plan.revision, archived: !archived }),
      });
      if (!response.ok)
        throw new Error(response.status === 409
          ? "Kế hoạch đã thay đổi ở nơi khác. Hãy tải lại danh sách."
          : "Chưa cập nhật được trạng thái kế hoạch. Vui lòng thử lại.");
      await cache.invalidateQueries({ queryKey: ["preschool"] });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Không thể cập nhật kế hoạch.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <span className="ps-plan-action">
      <button type="button" aria-label={archived ? "Khôi phục kế hoạch" : "Lưu trữ kế hoạch"}
        title={archived ? "Khôi phục kế hoạch" : "Lưu trữ kế hoạch"} disabled={busy} onClick={() => void toggle()}>
        <RotateCcw size={17} />
      </button>
      {error ? <span role="alert">{error}</span> : null}
    </span>
  );
}
