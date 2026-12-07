"use client";

import { useState } from "react";
import { Sparkles, Plus, Trash2 } from "../ui/icons.js";
import type { MeetingAgendaOutput } from "@soanday/ai-contracts";
import { Card } from "../ui/card.js";
import { Button } from "../ui/button.js";
import { Chip } from "./chips.js";
import { requestQueuedAi } from "../../lib/ai/poll-interactive-job.js";
import { AiFailureNote, aiPlanBlockMessage } from "./ai-failure-note.js";

interface AgendaSection {
  title: string;
  duration_minutes: number;
  bullets: string[];
}
interface ChecklistItem {
  text: string;
  done: boolean;
}

/**
 * Editable class-meeting agenda (docs/04 Screen 14). The teacher can generate an
 * AI draft, edit every section, tick the checklist, save the draft, and then
 * explicitly Approve/Publish. AI output only fills the editor — it never
 * auto-saves or auto-publishes. An AI failure keeps the current edits intact.
 */
export function WeeklyMeetingEditor({
  classId,
  week,
  initialAgenda,
  initialChecklist,
  initialStatus,
}: {
  classId: string;
  week: string;
  initialAgenda: AgendaSection[];
  initialChecklist: ChecklistItem[];
  initialStatus: "draft" | "approved" | "published";
}) {
  const [sections, setSections] = useState<AgendaSection[]>(initialAgenda);
  const [checklist, setChecklist] = useState<ChecklistItem[]>(initialChecklist);
  const [status, setStatus] = useState(initialStatus);
  const [aiState, setAiState] = useState<"idle" | "loading" | "error">("idle");
  const [aiPlanBlock, setAiPlanBlock] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");

  async function generateAgenda() {
    setAiState("loading");
    try {
      const { draft } = await requestQueuedAi<{ draft: MeetingAgendaOutput }>(
        `/api/homeroom/weekly-meeting/${classId}/agenda?week=${week}`,
        { method: "POST" },
      );
      setSections(draft.sections.map((s) => ({ title: s.title, duration_minutes: s.duration_minutes, bullets: s.bullets })));
      setAiState("idle");
    } catch (error) {
      setAiPlanBlock(aiPlanBlockMessage(error));
      setAiState("error");
    }
  }

  async function persist(nextStatus?: "draft" | "approved" | "published") {
    setSaveState("saving");
    try {
      const res = await fetch(`/api/homeroom/weekly-meeting/${classId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          nextStatus
            ? { action: "status", week, status: nextStatus }
            : { action: "save", week, agenda_content: { sections }, checklist, generated_by_ai: aiState !== "idle" ? true : undefined },
        ),
      });
      if (!res.ok) throw new Error("save");
      if (nextStatus) setStatus(nextStatus);
      setSaveState("saved");
      setTimeout(() => setSaveState("idle"), 1500);
    } catch {
      setSaveState("error");
    }
  }

  return (
    <Card>
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-base font-semibold text-ink-900">Kịch bản sinh hoạt lớp
          <Chip tone={status === "published" ? "success" : status === "approved" ? "info" : "neutral"}>
            {status === "published" ? "Đã xuất bản" : status === "approved" ? "Đã duyệt" : "Bản nháp"}
          </Chip>
        </h2>
        <Button variant="secondary" onClick={generateAgenda} disabled={aiState === "loading"}>
          <Sparkles className="h-4 w-4 text-violet-500" aria-hidden="true" /> {aiState === "loading" ? "Đang tạo…" : "Tạo nội dung bằng AI"}
        </Button>
      </div>
      {aiState === "error" ? <AiFailureNote planBlock={aiPlanBlock} fallback="Không tạo được nội dung AI. Bạn vẫn có thể soạn thủ công và thử lại." className="mt-2 text-sm text-rose-600" /> : null}

      <div className="mt-4 space-y-4">
        {sections.length === 0 ? (
          <p className="text-sm text-ink-500">Chưa có nội dung. Nhấn “Tạo nội dung bằng AI” hoặc thêm phần thủ công.</p>
        ) : null}
        {sections.map((section, si) => (
          <div key={si} className="rounded-lg border border-canvas-200 p-3">
            <div className="flex items-center gap-2">
              <input
                aria-label={`Tiêu đề phần ${si + 1}`}
                value={section.title}
                onChange={(e) => updateSection(si, { title: e.target.value })}
                className="flex-1 rounded-md border border-canvas-300 px-2 py-1 text-sm font-medium text-ink-900"
              />
              <input
                aria-label="Thời lượng (phút)"
                type="number"
                min={0}
                value={section.duration_minutes}
                onChange={(e) => updateSection(si, { duration_minutes: Number(e.target.value) })}
                className="w-20 rounded-md border border-canvas-300 px-2 py-1 text-sm"
              />
              <span className="text-xs text-ink-500">phút</span>
              <button type="button" aria-label="Xóa phần" onClick={() => setSections((p) => p.filter((_, i) => i !== si))} className="text-ink-400 hover:text-rose-600">
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <ul className="mt-2 space-y-1">
              {section.bullets.map((b, bi) => (
                <li key={bi} className="flex items-center gap-2">
                  <span aria-hidden="true" className="text-ink-400">•</span>
                  <input
                    aria-label={`Ý ${bi + 1}`}
                    value={b}
                    onChange={(e) => updateBullet(si, bi, e.target.value)}
                    className="flex-1 rounded-md border border-canvas-200 px-2 py-1 text-sm text-ink-700"
                  />
                  <button type="button" aria-label="Xóa ý" onClick={() => updateSection(si, { bullets: section.bullets.filter((_, i) => i !== bi) })} className="text-ink-400 hover:text-rose-600">
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
            <button type="button" onClick={() => updateSection(si, { bullets: [...section.bullets, ""] })} className="mt-1 inline-flex items-center gap-1 text-xs text-brand-600 hover:underline">
              <Plus className="h-3 w-3" aria-hidden="true" /> Thêm ý
            </button>
          </div>
        ))}
        <Button variant="secondary" onClick={() => setSections((p) => [...p, { title: "Phần mới", duration_minutes: 5, bullets: [""] }])}>
          <Plus className="h-4 w-4" aria-hidden="true" /> Thêm phần
        </Button>
      </div>

      {/* Checklist */}
      <div className="mt-6">
        <h3 className="text-sm font-semibold text-ink-800">Checklist tuần</h3>
        <ul className="mt-2 space-y-1">
          {checklist.map((item, i) => (
            <li key={i} className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={item.done} onChange={(e) => setChecklist((p) => p.map((x, j) => (j === i ? { ...x, done: e.target.checked } : x)))} className="h-4 w-4" />
              <input aria-label={`Việc ${i + 1}`} value={item.text} onChange={(e) => setChecklist((p) => p.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} className="flex-1 rounded-md border border-canvas-200 px-2 py-1" />
            </li>
          ))}
        </ul>
        <button type="button" onClick={() => setChecklist((p) => [...p, { text: "", done: false }])} className="mt-1 inline-flex items-center gap-1 text-xs text-brand-600 hover:underline">
          <Plus className="h-3 w-3" aria-hidden="true" /> Thêm việc
        </button>
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-2 border-t border-canvas-200 pt-4">
        <Button onClick={() => persist()} disabled={saveState === "saving"}>{saveState === "saving" ? "Đang lưu…" : "Lưu kế hoạch"}</Button>
        {status === "draft" ? <Button variant="secondary" onClick={() => persist("approved")}>Duyệt</Button> : null}
        {status !== "published" ? <Button variant="secondary" onClick={() => persist("published")}>Xuất bản sinh hoạt</Button> : null}
        {saveState === "saved" ? <span className="text-sm text-emerald-600">Đã lưu</span> : null}
        {saveState === "error" ? <span role="alert" className="text-sm text-rose-600">Lưu thất bại, thử lại.</span> : null}
      </div>
    </Card>
  );

  function updateSection(index: number, patch: Partial<AgendaSection>) {
    setSections((prev) => prev.map((s, i) => (i === index ? { ...s, ...patch } : s)));
  }
  function updateBullet(si: number, bi: number, value: string) {
    setSections((prev) => prev.map((s, i) => (i === si ? { ...s, bullets: s.bullets.map((b, j) => (j === bi ? value : b)) } : s)));
  }
}
