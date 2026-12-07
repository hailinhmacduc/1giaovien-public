"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Sparkles, RefreshCw } from "../ui/icons.js";
import type { InterventionOutput } from "@soanday/ai-contracts";
import { requestQueuedAi } from "../../lib/ai/poll-interactive-job.js";
import { AiFailureNote, aiPlanBlockMessage } from "./ai-failure-note.js";
import { Card } from "../ui/card.js";
import { Button } from "../ui/button.js";
import { Modal, ModalField, modalInputClass } from "../ui/modal.js";
import { RiskChip, Chip } from "./chips.js";
import { EmptyState } from "./empty-state.js";
import { StudentAvatar } from "./student-avatar.js";

interface CaseRow {
  id: string;
  student_id: string;
  student_name: string;
  gender: string | null;
  risk_score: number;
  risk_level: string;
  reasons: Array<{ factor?: string; points?: number; detail?: string }> | unknown[];
  status: string;
  last_action: string | null;
  interventions?: Array<{ id: string; action_type: string; note: string | null; status_from: string | null; status_to: string | null; performed_at: string }>;
}

function interventionDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString("vi-VN");
}

const STATUS_LABEL: Record<string, string> = {
  detected: "Mới phát hiện",
  monitoring: "Đang theo dõi",
  intervening: "Đang can thiệp",
  improving: "Có tiến triển",
  resolved: "Đã xử lý",
};

const NEXT_STATES = ["monitoring", "intervening", "improving", "resolved"];

const RISK_FILTERS = [
  { value: "all", label: "Tất cả mức độ" },
  { value: "critical", label: "Rất cao" },
  { value: "high", label: "Cao" },
  { value: "medium", label: "Cảnh báo" },
  { value: "watch", label: "Theo dõi" },
];

export function AttentionBoard({
  classId,
  initialCases,
  initialCaseId,
}: {
  classId: string;
  initialCases: CaseRow[];
  /** Hồ sơ mở sẵn khi giáo viên bấm từ việc cần xử lý ở Tổng quan sang. */
  initialCaseId?: string | null;
}) {
  const [cases, setCases] = useState<CaseRow[]>(initialCases);
  const [selectedId, setSelectedId] = useState<string | null>(
    (initialCaseId && initialCases.some((item) => item.id === initialCaseId) ? initialCaseId : null)
      ?? initialCases[0]?.id
      ?? null,
  );
  const [riskFilter, setRiskFilter] = useState("all");
  const [recalcing, setRecalcing] = useState(false);
  const [suggestion, setSuggestion] = useState<InterventionOutput | null>(null);
  const [suggestState, setSuggestState] = useState<"idle" | "loading" | "error">("idle");
  const [suggestPlanBlock, setSuggestPlanBlock] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pendingState, setPendingState] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState("");

  const selected = cases.find((c) => c.id === selectedId) ?? null;

  const filtered = useMemo(
    () => (riskFilter === "all" ? cases : cases.filter((c) => c.risk_level === riskFilter)),
    [cases, riskFilter],
  );

  const kpis = useMemo(() => {
    return {
      total: cases.length,
      high: cases.filter((c) => c.risk_level === "high" || c.risk_level === "critical").length,
      monitoring: cases.filter((c) => c.status === "monitoring" || c.status === "detected").length,
      intervening: cases.filter((c) => c.status === "intervening").length,
      improving: cases.filter((c) => c.status === "improving").length,
    };
  }, [cases]);

  async function recalc() {
    setRecalcing(true);
    try {
      const res = await fetch(`/api/homeroom/attention/${classId}`, { method: "POST" });
      if (res.ok) {
        const body = await res.json();
        setCases(body.items as CaseRow[]);
      }
    } finally {
      setRecalcing(false);
    }
  }

  async function transition(nextState: string, note: string) {
    if (!selected) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/homeroom/attention/cases/${selected.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nextState, note }),
      });
      if (res.ok) {
        setCases((prev) => prev.map((c) => (c.id === selected.id ? { ...c, status: nextState } : c)));
      }
    } finally {
      setBusy(false);
      setPendingState(null);
      setNoteDraft("");
    }
  }

  async function suggest() {
    if (!selected) return;
    setSuggestState("loading");
    setSuggestion(null);
    try {
      const body = await requestQueuedAi<{ draft: InterventionOutput }>(
        `/api/homeroom/attention/cases/${selected.id}/suggest`,
        { method: "POST" },
      );
      setSuggestion(body.draft);
      setSuggestState("idle");
    } catch (error) {
      setSuggestPlanBlock(aiPlanBlockMessage(error));
      setSuggestState("error");
    }
  }

  if (cases.length === 0) {
    return (
      <div className="flex flex-col gap-4">
        <div className="flex justify-end">
          <Button variant="secondary" onClick={recalc} disabled={recalcing}>
            <RefreshCw className="h-4 w-4" aria-hidden="true" /> {recalcing ? "Đang tính..." : "Tính lại rủi ro"}
          </Button>
        </div>
        <EmptyState title="Chưa có học sinh cần chú ý" description="Nhấn “Tính lại rủi ro” để hệ thống phân tích chuyên cần, học tập và hành vi." />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {/* KPIs */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <Kpi label="Tổng cần chú ý" value={kpis.total} />
        <Kpi label="Mức cao" value={kpis.high} tone="text-rose-600" />
        <Kpi label="Theo dõi" value={kpis.monitoring} tone="text-amber-600" />
        <Kpi label="Đang can thiệp" value={kpis.intervening} tone="text-brand-600" />
        <Kpi label="Có tiến triển" value={kpis.improving} tone="text-emerald-600" />
      </div>

      <div className="flex items-center justify-between gap-3">
        <select value={riskFilter} onChange={(e) => setRiskFilter(e.target.value)} className="rounded-lg border border-canvas-300 bg-canvas-50 px-3 py-1.5 text-sm">
          {RISK_FILTERS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
        </select>
        <Button variant="secondary" onClick={recalc} disabled={recalcing}>
          <RefreshCw className="h-4 w-4" aria-hidden="true" /> {recalcing ? "Đang tính..." : "Tính lại rủi ro"}
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Ranked list */}
        <Card className="lg:col-span-2 overflow-x-auto p-0">
          <table className="w-full min-w-[560px] text-sm">
            <thead className="border-b border-canvas-200 text-left text-xs text-ink-500">
              <tr>
                <th className="px-4 py-3">#</th>
                <th className="px-4 py-3">Họ tên</th>
                <th className="px-4 py-3">Lý do chính</th>
                <th className="px-4 py-3">Mức độ</th>
                <th className="px-4 py-3">Chỉ số</th>
                <th className="px-4 py-3">Trạng thái</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((c, i) => {
                const reasons = (c.reasons as Array<{ detail?: string }>) ?? [];
                return (
                  <tr
                    key={c.id}
                    onClick={() => { setSelectedId(c.id); setSuggestion(null); setSuggestState("idle"); }}
                    className={`cursor-pointer border-b border-canvas-100 hover:bg-canvas-50 ${selectedId === c.id ? "bg-brand-50/50" : ""}`}
                  >
                    <td className="px-4 py-3 text-ink-400">{i + 1}</td>
                    <td className="px-4 py-3 font-medium text-ink-800">
                      <span className="flex items-center gap-2">
                        <StudentAvatar seed={c.student_id} name={c.student_name} gender={c.gender} size="sm" />
                        <span>{c.student_name}</span>
                      </span>
                    </td>
                    <td className="px-4 py-3 text-ink-500">{reasons[0]?.detail ?? "—"}</td>
                    <td className="px-4 py-3"><RiskChip level={c.risk_level} /></td>
                    <td className="px-4 py-3 font-semibold text-ink-900">{c.risk_score}</td>
                    <td className="px-4 py-3"><Chip tone="neutral">{STATUS_LABEL[c.status] ?? c.status}</Chip></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>

        {/* Case panel */}
        <Card>
          {selected ? (
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <div>
                  <p className="flex items-center gap-2 font-semibold text-ink-900">
                    <StudentAvatar seed={selected.student_id} name={selected.student_name} gender={selected.gender} size="md" />
                    <span>{selected.student_name}</span>
                  </p>
                  <p className="text-xs text-ink-500">{STATUS_LABEL[selected.status]}</p>
                </div>
                <RiskChip level={selected.risk_level} />
              </div>
              <div className="rounded-lg bg-canvas-50 p-3">
                <p className="text-3xl font-semibold text-ink-900">{selected.risk_score}<span className="text-sm text-ink-400">/100</span></p>
                <p className="text-xs text-ink-500">Chỉ số rủi ro</p>
              </div>

              <div>
                <p className="text-sm font-medium text-ink-700">Lý do chính</p>
                <ul className="mt-1 space-y-1 text-sm text-ink-600">
                  {((selected.reasons as Array<{ detail?: string; points?: number }>) ?? []).map((r, i) => (
                    <li key={i} className="flex justify-between gap-2">
                      <span>{r.detail}</span>
                      {typeof r.points === "number" ? <span className="text-ink-400">+{r.points}</span> : null}
                    </li>
                  ))}
                </ul>
              </div>

              {/* Ba việc GVCN thực sự làm khi một em có vấn đề. Trước đây khung
                  này chỉ đổi được trạng thái hồ sơ, nên hệ thống phát hiện giỏi
                  mà không dẫn ai tới hành động nào: ba hồ sơ mở, không một lần
                  can thiệp, không một tin nhắn nào được gửi. */}
              {/* Đã làm gì rồi — trước "Làm gì tiếp", vì việc đầu tiên GVCN cần
                  biết là mình (hoặc GVCN cũ) đã gọi phụ huynh chưa, đã đổi chỗ
                  ngồi chưa. Không có mục này thì con số "đã ghi 3 lần can
                  thiệp" ở Tổng quan dẫn tới một màn không nói gì thêm. */}
              <div>
                <p className="text-sm font-medium text-ink-700">Đã làm gì</p>
                {selected.interventions && selected.interventions.length > 0 ? (
                  <ol className="mt-1 space-y-1.5 text-sm text-ink-600">
                    {selected.interventions.map((item) => (
                      <li key={item.id} className="flex gap-2">
                        <span className="shrink-0 text-xs text-ink-400">{interventionDate(item.performed_at)}</span>
                        <span className="min-w-0">
                          {item.note?.trim()
                            ? item.note
                            : item.status_to
                              ? `Chuyển sang “${STATUS_LABEL[item.status_to] ?? item.status_to}”`
                              : "Đã ghi nhận một lần can thiệp"}
                        </span>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="mt-1 text-sm text-ink-500">Chưa ghi lần can thiệp nào cho em này.</p>
                )}
              </div>

              <div>
                <p className="text-sm font-medium text-ink-700">Làm gì tiếp</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Link href={`/so-chu-nhiem/${classId}/phu-huynh?student=${selected.student_id}`} className="hr-btn hr-btn-primary">
                    Nhắn phụ huynh
                  </Link>
                  <Link href={`/so-chu-nhiem/${classId}/so-do-cho-ngoi`} className="hr-btn hr-btn-ghost">
                    Đổi chỗ ngồi
                  </Link>
                  <Link href={`/so-chu-nhiem/${classId}/hoc-sinh/${selected.student_id}`} className="hr-btn hr-btn-ghost">
                    Hồ sơ em
                  </Link>
                </div>
              </div>

              <div>
                <p className="text-sm font-medium text-ink-700">Chuyển trạng thái hồ sơ</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {NEXT_STATES.filter((s) => s !== selected.status).map((s) => (
                    <Button key={s} variant="secondary" onClick={() => { setNoteDraft(""); setPendingState(s); }} disabled={busy}>{STATUS_LABEL[s]}</Button>
                  ))}
                </div>
              </div>

              {/* AI suggestion */}
              <div className="rounded-lg border border-violet-200 bg-violet-50/40 p-3">
                <div className="flex items-center justify-between">
                  <p className="flex items-center gap-1 text-sm font-medium text-ink-800"><Sparkles className="h-4 w-4 text-violet-500" aria-hidden="true" /> AI gợi ý can thiệp</p>
                  <Button variant="secondary" onClick={suggest} disabled={suggestState === "loading"}>{suggestState === "loading" ? "Đang tạo..." : "Gợi ý"}</Button>
                </div>
                {suggestState === "error" ? <AiFailureNote planBlock={suggestPlanBlock} fallback="Không tạo được gợi ý, thử lại sau." className="mt-2 text-xs text-rose-600" /> : null}
                {suggestion ? (
                  <div className="mt-2 space-y-1 text-sm text-ink-700">
                    <p><span className="font-medium">Ưu tiên:</span> {suggestion.priority} · theo dõi {suggestion.follow_up_window_days} ngày</p>
                    <ul className="list-disc pl-5 text-ink-600">
                      {suggestion.recommended_actions?.map((a, i) => <li key={i}>{a}</li>)}
                    </ul>
                    <p className="text-xs text-ink-400">Bản nháp do AI tạo — giáo viên quyết định thực hiện.</p>
                  </div>
                ) : null}
              </div>
            </div>
          ) : (
            <p className="text-sm text-ink-500">Chọn một học sinh để xem chi tiết.</p>
          )}
        </Card>
      </div>

      {pendingState ? (
        <Modal
          title={`Chuyển sang “${STATUS_LABEL[pendingState]}”`}
          description={selected ? `Học sinh: ${selected.student_name}` : undefined}
          size="sm"
          onClose={() => setPendingState(null)}
          onSubmit={() => transition(pendingState, noteDraft.trim())}
          footer={
            <>
              <Button variant="secondary" onClick={() => setPendingState(null)}>Huỷ</Button>
              <Button type="submit" disabled={busy}>{busy ? "Đang lưu…" : "Xác nhận"}</Button>
            </>
          }
        >
          <ModalField label="Ghi chú" hint="Không bắt buộc — dùng để lưu lại lý do/việc đã làm.">
            <textarea
              value={noteDraft}
              onChange={(e) => setNoteDraft(e.target.value)}
              rows={3}
              placeholder="Ví dụ: Đã trao đổi với phụ huynh ngày hôm nay."
              className={modalInputClass}
            />
          </ModalField>
        </Modal>
      ) : null}
    </div>
  );
}

function Kpi({ label, value, tone = "text-ink-900" }: { label: string; value: number; tone?: string }) {
  return (
    <Card className="py-3">
      <p className={`text-2xl font-semibold ${tone}`}>{value}</p>
      <p className="text-xs text-ink-500">{label}</p>
    </Card>
  );
}
