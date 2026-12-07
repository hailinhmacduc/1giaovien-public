"use client";

import { useState } from "react";
import { Sparkles, TrendingUp } from "../ui/icons.js";
import type { WeeklySummaryOutput } from "@soanday/ai-contracts";
import { Card } from "../ui/card.js";
import { Button } from "../ui/button.js";
import { requestQueuedAi } from "../../lib/ai/poll-interactive-job.js";
import { AiFailureNote, aiPlanBlockMessage } from "./ai-failure-note.js";

/**
 * AI weekly-summary card (mockup 01, docs/08). By default it shows a few
 * deterministic insight bullets derived from the class aggregates (so the card
 * is informative without a network call). "Tạo tóm tắt" then queues a richer
 * AI draft — never auto-run, never auto-applied. A worker/provider failure
 * shows an inline retry and never blocks the rest of the dashboard.
 */
export function WeeklySummaryCard({ classId, initialInsights = [] }: { classId: string; initialInsights?: string[] }) {
  const [state, setState] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [planBlock, setPlanBlock] = useState<string | null>(null);
  const [draft, setDraft] = useState<WeeklySummaryOutput | null>(null);

  async function generate() {
    setState("loading");
    try {
      const body = await requestQueuedAi<{ draft: WeeklySummaryOutput }>(
        `/api/homeroom/classes/${classId}/ai/weekly-summary`,
        { method: "POST" },
      );
      setDraft(body.draft);
      setState("done");
    } catch (error) {
      setPlanBlock(aiPlanBlockMessage(error));
      setState("error");
    }
  }

  return (
    <Card className="flex h-full flex-col border-violet-200 bg-violet-50/40">
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-base font-semibold text-ink-900">
          <Sparkles className="h-4 w-4 text-violet-500" aria-hidden="true" /> AI tóm tắt tuần
        </h2>
        {state !== "loading" ? (
          <Button variant="secondary" onClick={generate}>{state === "idle" ? "Tạo tóm tắt" : "Tạo lại"}</Button>
        ) : null}
      </div>

      {/* Deterministic insight bullets shown by default. */}
      {state === "idle" || state === "error" ? (
        initialInsights.length > 0 ? (
          <ul className="mt-3 space-y-2 text-sm">
            {initialInsights.map((it, i) => (
              <li key={i} className="flex items-start gap-2 text-ink-700">
                <TrendingUp className="mt-0.5 h-4 w-4 shrink-0 text-violet-400" aria-hidden="true" />
                <span>{it}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-sm text-ink-500">Nhấn “Tạo tóm tắt” để AI phân tích dữ liệu tuần và gợi ý hành động.</p>
        )
      ) : null}

      {state === "loading" ? <p className="mt-3 text-sm text-ink-500" aria-live="polite">Đang tạo tóm tắt…</p> : null}
      {state === "error" ? (
        <AiFailureNote planBlock={planBlock} fallback="Không tạo được tóm tắt AI. Trên đây là tóm tắt nhanh; bạn có thể thử lại." className="mt-2 text-xs text-rose-600" />
      ) : null}

      {state === "done" && draft ? (
        <div className="mt-3 space-y-3 text-sm">
          <p className="text-ink-800">{draft.summary}</p>
          {draft.highlights?.length ? <Section title="Điểm nổi bật" items={draft.highlights} /> : null}
          {draft.concerns?.length ? <Section title="Cần quan tâm" items={draft.concerns} /> : null}
          {draft.suggested_actions?.length ? <Section title="Gợi ý hành động" items={draft.suggested_actions} /> : null}
          <p className="text-xs text-ink-400">Bản nháp do AI tạo — vui lòng kiểm tra trước khi sử dụng.</p>
        </div>
      ) : null}
    </Card>
  );
}

function Section({ title, items }: { title: string; items: string[] }) {
  return (
    <div>
      <p className="font-medium text-ink-700">{title}</p>
      <ul className="mt-1 list-disc space-y-0.5 pl-5 text-ink-600">
        {items.map((it, i) => <li key={i}>{it}</li>)}
      </ul>
    </div>
  );
}
