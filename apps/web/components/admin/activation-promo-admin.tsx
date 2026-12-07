"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  type ActivationPromotionPublicConfig,
  type ActivationPromotionStage,
  type ActivationPromotionDraft,
} from "../../lib/activation-promotion-config.js";
import type { AdminPromotionCode } from "../../lib/admin/admin-promotion-code-service.js";
import { AdminReusablePromotionCodes } from "./admin-reusable-promotion-codes.js";
import { ActivationPromoMockup } from "./activation-promo-mockup.js";

function previewStage(stage: ActivationPromotionStage): "live" | "scheduled" | "ended" {
  return stage === "scheduled" || stage === "ended" ? stage : "live";
}

export function ActivationPromoAdmin({ promotionCodes, canManagePromotionCodes = false }: { promotionCodes?: AdminPromotionCode[]; canManagePromotionCodes?: boolean }): JSX.Element {
  const [promotion, setPromotion] = useState<ActivationPromotionPublicConfig | null>(null);
  const [, setRevision] = useState(0);
  const revisionRef = useRef(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/admin/activation-promotion", { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        const payload = await response.json().catch(() => ({})) as { promotion?: ActivationPromotionPublicConfig; error?: string };
        if (!response.ok || !payload.promotion) throw new Error(payload.error ?? "unavailable");
        setPromotion(payload.promotion);
        revisionRef.current = payload.promotion.revision;
        setRevision(payload.promotion.revision);
      })
      .catch((caught: unknown) => {
        if ((caught as { name?: string })?.name === "AbortError") return;
        setError("Không tải được cấu hình khuyến mãi. Hãy tải lại trang hoặc kiểm tra quyền Admin.");
      });
    return () => controller.abort();
  }, []);

  async function saveDraft(draft: ActivationPromotionDraft): Promise<void> {
    if (!promotion) return;
    setError(null);
    const expectedRevision = revisionRef.current;
    const response = await fetch("/api/admin/activation-promotion", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      // The persisted view also carries its server revision; put the guarded
      // expected value last so the draft cannot accidentally overwrite it.
      body: JSON.stringify({ ...draft, revision: expectedRevision }),
    });
    const payload = await response.json().catch(() => ({})) as { promotion?: ActivationPromotionPublicConfig; error?: string };
    if (!response.ok || !payload.promotion) {
      if (response.status === 409) setError("Cấu hình đã được thay đổi ở phiên khác. Hãy tải lại để tiếp tục.");
      else if (response.status === 400) setError("Một số nội dung hoặc link chưa hợp lệ. Hãy kiểm tra lại các ô nhập.");
      else setError("Không thể lưu cấu hình lúc này. Hãy thử lại sau.");
      throw new Error(payload.error ?? "unavailable");
    }
    // Keep the child draft object stable so its local preview remains intact;
    // only the server revision/window status needs to move forward.
    revisionRef.current = payload.promotion.revision;
    setRevision(payload.promotion.revision);
  }

  if (error && !promotion) {
    return <div role="alert" className="rounded-2xl border border-red-200 bg-red-50 px-5 py-4 text-sm leading-6 text-red-700">{error}</div>;
  }
  if (!promotion) {
    return <div className="rounded-2xl border border-canvas-200 bg-canvas-50 px-5 py-6 text-sm text-ink-500" role="status">Đang tải cấu hình khuyến mãi…</div>;
  }

  return (
    <div>
      {error ? <p role="alert" className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-800">{error}</p> : null}
      <ActivationPromoMockup
        initialDraft={promotion}
        initialStage={previewStage(promotion.stage)}
        onSave={saveDraft}
        savedLabel="Đã lưu cấu hình"
      />
      {promotionCodes ? <AdminReusablePromotionCodes initialCodes={promotionCodes} canManage={canManagePromotionCodes} /> : null}
    </div>
  );
}
