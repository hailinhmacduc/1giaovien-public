"use client";

import { useEffect, useMemo, useState, useCallback } from "react";
import Link from "next/link";
import { Sparkles, Plus, Undo2, Award, Flag, TrendingUp, Bell, MessageSquare, Trophy, FileText, UserRound, Search } from "../ui/icons.js";
import type { LucideIcon } from "../ui/icons.js";
import type { StudentCommentOutput } from "@soanday/ai-contracts";
import { InteractiveAiRequestError, requestQueuedAi } from "../../lib/ai/poll-interactive-job.js";
import { AiFailureNote, aiPlanBlockMessage } from "./ai-failure-note.js";
import { Card } from "../ui/card.js";
import { Button } from "../ui/button.js";
import { StatStrip } from "./stat-strip.js";
import { Chip } from "./chips.js";
import { EmptyState } from "./empty-state.js";
import { QuickEventModal, type QuickEventOption, type QuickEventRule } from "./quick-event-modal.js";
import { StudentAvatar } from "./student-avatar.js";

interface EventRow {
  id: string;
  category: string;
  subtype: string | null;
  description: string | null;
  points_delta: number | null;
  occurred_at: string;
  reversed_event_id: string | null;
}

export interface DevStats {
  achievements: number;
  achievementsTrend: number | null;
  violations: number;
  violationsTrend: number | null;
  attentionCount: number;
  comments: number;
  commentCompletionPct: number;
}
export interface DevAttentionCase {
  id: string;
  student_id: string;
  student_name: string;
  reason: string;
  categoryLabel: string;
  categoryTone: string;
}
export interface DevStudentMeta {
  latestCategory: string | null;
  latestText: string | null;
}

const CATEGORY_LABEL: Record<string, string> = {
  achievement: "Thành tích", violation: "Vi phạm", reminder: "Nhắc nhở", improvement: "Tiến bộ", behavior: "Hành vi", comment: "Nhận xét", competition: "Thi đua",
};
const CATEGORY_TONE: Record<string, string> = {
  achievement: "success", violation: "danger", reminder: "warning", improvement: "info", comment: "violet", competition: "info", behavior: "violet",
};
const CATEGORY_ICON: Record<string, LucideIcon> = {
  achievement: Award, violation: Flag, behavior: Flag, improvement: TrendingUp, reminder: Bell, comment: MessageSquare,
};
const CATEGORY_DOT: Record<string, string> = {
  achievement: "bg-emerald-500", violation: "bg-rose-500", reminder: "bg-amber-500", improvement: "bg-brand-500", behavior: "bg-violet-500", comment: "bg-violet-400",
};
export function DevelopmentBoard({
  classId,
  students,
  studentGenders = {},
  groups,
  rules,
  stats,
  attentionCases,
  studentMeta,
}: {
  classId: string;
  students: QuickEventOption[];
  /** Giới tính theo id học sinh, để ảnh vẽ trùng với các màn khác. */
  studentGenders?: Record<string, string | null>;
  groups: QuickEventOption[];
  rules: QuickEventRule[];
  stats: DevStats;
  attentionCases: DevAttentionCase[];
  studentMeta: Record<string, DevStudentMeta>;
}) {
  const [selected, setSelected] = useState<string>(students[0]?.id ?? "");
  const [search, setSearch] = useState("");
  const [events, setEvents] = useState<EventRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [comment, setComment] = useState("");
  const [aiState, setAiState] = useState<"idle" | "loading" | "error">("idle");
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiPlanBlock, setAiPlanBlock] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedNote, setSavedNote] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!selected) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/homeroom/development/${classId}/comment?student=${selected}`);
      const body = await res.json();
      setEvents((body.items as EventRow[]) ?? []);
    } finally {
      setLoading(false);
    }
  }, [classId, selected]);

  useEffect(() => { load(); }, [load]);

  const filtered = useMemo(
    () => students.filter((s) => s.label.toLowerCase().includes(search.toLowerCase())),
    [students, search],
  );
  const selectedLabel = students.find((s) => s.id === selected)?.label ?? "";

  async function aiSuggest() {
    setAiState("loading");
    setAiError(null);
    try {
      const body = await requestQueuedAi<{ draft: StudentCommentOutput }>(`/api/homeroom/development/${classId}/ai-comment`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ studentId: selected }),
      });
      const draft = body.draft;
      setComment(draft.comment + (draft.improvements?.length ? `\nCần cải thiện: ${draft.improvements.join(", ")}.` : ""));
      setAiState("idle");
    } catch (error) {
      // Route trả 422 khi học sinh chưa có dữ liệu; nói rõ để giáo viên biết
      // cần ghi nhận gì trước, thay vì báo lỗi chung chung.
      const code = error instanceof InteractiveAiRequestError ? error.code : null;
      setAiError(
        code === "insufficient_data"
          ? "Em này chưa có dữ liệu điểm danh, điểm số hay sự kiện nào. Hãy ghi nhận dữ liệu trước khi nhờ AI viết nhận xét."
          : null,
      );
      setAiPlanBlock(aiPlanBlockMessage(error));
      setAiState("error");
    }
  }

  async function saveComment() {
    if (!comment.trim()) return;
    setSaving(true);
    setSavedNote(null);
    try {
      const res = await fetch(`/api/homeroom/development/${classId}/comment`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ studentId: selected, text: comment, aiGenerated: false }),
      });
      if (!res.ok) throw new Error("save");
      setSavedNote("Đã lưu nhận xét.");
      setComment("");
      load();
    } catch {
      setSavedNote("Không lưu được, vui lòng thử lại.");
    } finally {
      setSaving(false);
    }
  }

  async function reverse(eventId: string) {
    await fetch(`/api/homeroom/events/${classId}/${eventId}/reverse`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason: "Hoàn tác" }) });
    load();
  }

  if (students.length === 0) {
    return <EmptyState title="Lớp chưa có học sinh" description="Thêm học sinh để ghi nhận rèn luyện và nhận xét." />;
  }

  return (
    <div className="flex flex-col gap-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-ink-900">Rèn luyện & Nhận xét</h2>
        <Button onClick={() => setModalOpen(true)}><Plus className="h-4 w-4" aria-hidden="true" /> Ghi nhận sự kiện</Button>
      </div>

      {/* KPI row */}
      <StatStrip
        items={[
          {
            label: "Thành tích",
            value: stats.achievements,
            hint: stats.achievementsTrend !== null ? `${Math.abs(stats.achievementsTrend)}% so với tháng trước` : "Trong tháng",
            trend: stats.achievementsTrend === null || stats.achievementsTrend === 0 ? undefined : stats.achievementsTrend > 0 ? "up" : "down",
            tone: "good",
            icon: <Trophy aria-hidden="true" />,
          },
          {
            // Vi phạm giảm là tin tốt, nên mũi tên đi ngược dấu của con số.
            label: "Vi phạm",
            value: stats.violations,
            hint: stats.violationsTrend !== null ? `${Math.abs(stats.violationsTrend)}% so với tháng trước` : "Trong tháng",
            trend: stats.violationsTrend === null || stats.violationsTrend === 0 ? undefined : stats.violationsTrend > 0 ? "down" : "up",
            tone: stats.violations > 0 ? "warn" : undefined,
            icon: <Flag aria-hidden="true" />,
          },
          {
            label: "Học sinh cần chú ý",
            value: stats.attentionCount,
            hint: "Đang theo dõi",
            tone: stats.attentionCount > 0 ? "bad" : undefined,
            icon: <UserRound aria-hidden="true" />,
          },
          {
            label: "Nhận xét đã tạo",
            value: stats.comments,
            hint: `${stats.commentCompletionPct}% hoàn thành`,
            icon: <FileText aria-hidden="true" />,
          },
        ]}
      />

      {/* Body: student list | detail+timeline | attention */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-4">
        <Card className="lg:col-span-1">
          <h3 className="text-sm font-semibold text-ink-900">Danh sách học sinh</h3>
          <div className="relative mt-2">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-ink-400" aria-hidden="true" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Tìm học sinh…" className="w-full rounded-lg border border-canvas-300 bg-canvas-50 py-2 pl-8 pr-3 text-sm focus:border-brand-400 focus:outline-none focus:ring-2 focus:ring-brand-100" />
          </div>
          <ul className="mt-2 max-h-[30rem] space-y-1 overflow-y-auto">
            {filtered.map((s) => {
              const meta = studentMeta[s.id];
              const cat = meta?.latestCategory ?? null;
              return (
                <li key={s.id}>
                  <button type="button" onClick={() => setSelected(s.id)} className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left ${selected === s.id ? "bg-brand-50" : "hover:bg-canvas-100"}`}>
                    <StudentAvatar seed={s.id} name={s.label} gender={studentGenders[s.id] ?? null} size="sm" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-ink-800">{s.label}</span>
                      {meta?.latestText ? <span className="block truncate text-xs text-ink-500">{meta.latestText}</span> : null}
                    </span>
                    {cat ? <Chip tone={CATEGORY_TONE[cat] ?? "neutral"}>{CATEGORY_LABEL[cat] ?? cat}</Chip> : null}
                  </button>
                </li>
              );
            })}
          </ul>
        </Card>

        {/* Center: selected detail + timeline */}
        <Card className="lg:col-span-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              {selected ? (
                <StudentAvatar seed={selected} name={selectedLabel || "?"} gender={studentGenders[selected] ?? null} size="md" />
              ) : (
                <span className="flex h-10 w-10 items-center justify-center rounded-full bg-canvas-200 text-sm font-semibold text-ink-500">?</span>
              )}
              <div>
                <p className="text-base font-semibold text-ink-900">{selectedLabel}</p>
                <p className="text-xs text-ink-500">Dòng thời gian rèn luyện</p>
              </div>
            </div>
            <Link href={`/so-chu-nhiem/${classId}/hoc-sinh/${selected}`} className="text-sm text-brand-600 hover:underline">Xem hồ sơ →</Link>
          </div>

          {loading ? (
            <p className="mt-4 text-sm text-ink-500">Đang tải…</p>
          ) : events.length > 0 ? (
            <ul className="mt-4 space-y-4">
              {events.map((e) => {
                const Icon = CATEGORY_ICON[e.category] ?? Award;
                return (
                  <li key={e.id} className={`flex gap-3 ${e.reversed_event_id ? "opacity-60" : ""}`}>
                    <div className="flex flex-col items-center">
                      <span className={`flex h-8 w-8 items-center justify-center rounded-full text-white ${CATEGORY_DOT[e.category] ?? "bg-ink-400"}`}><Icon className="h-4 w-4" aria-hidden="true" /></span>
                    </div>
                    <div className="min-w-0 flex-1 pb-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="truncate text-sm font-medium text-ink-800">{e.description || e.subtype || CATEGORY_LABEL[e.category] || e.category}</p>
                        <div className="flex shrink-0 items-center gap-2">
                          {e.points_delta != null ? <span className={`text-sm font-semibold ${e.points_delta >= 0 ? "text-emerald-600" : "text-rose-600"}`}>{e.points_delta >= 0 ? "+" : ""}{e.points_delta}</span> : null}
                          <span className="text-xs text-ink-400">{new Date(e.occurred_at).toLocaleDateString("vi-VN")}</span>
                          {!e.reversed_event_id ? (
                            <button type="button" onClick={() => reverse(e.id)} aria-label="Hoàn tác" className="rounded p-1 text-ink-300 hover:bg-canvas-100 hover:text-ink-600"><Undo2 className="h-3.5 w-3.5" /></button>
                          ) : null}
                        </div>
                      </div>
                      <p className="text-xs text-ink-500">{CATEGORY_LABEL[e.category] ?? e.category}{e.subtype && e.subtype !== e.description ? ` · ${e.subtype}` : ""}</p>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="mt-4 text-sm text-ink-500">Chưa có sự kiện nào cho học sinh này. Bấm “Ghi nhận sự kiện” để thêm.</p>
          )}
        </Card>

        {/* Right: attention */}
        <Card className="lg:col-span-1">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-ink-900">Học sinh cần chú ý</h3>
            <Link href={`/so-chu-nhiem/${classId}/can-chu-y`} className="text-xs text-brand-600 hover:underline">Xem tất cả</Link>
          </div>
          {attentionCases.length > 0 ? (
            <ul className="mt-3 space-y-3">
              {attentionCases.map((c) => (
                <li key={c.id} className="flex items-center gap-2">
                  <StudentAvatar seed={c.student_id} name={c.student_name} gender={studentGenders[c.student_id] ?? null} size="sm" />
                  <div className="min-w-0 flex-1">
                    <button type="button" onClick={() => setSelected(c.student_id)} className="block max-w-full truncate text-left text-sm font-medium text-ink-800 hover:underline">{c.student_name}</button>
                    <p className="truncate text-xs text-ink-500">{c.reason}</p>
                  </div>
                  <Chip tone={c.categoryTone}>{c.categoryLabel}</Chip>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-sm text-ink-500">Không có học sinh nào cần chú ý.</p>
          )}
        </Card>
      </div>

      {/* Comment editor */}
      <Card>
        <h3 className="flex items-center gap-2 text-base font-semibold text-ink-900"><Sparkles className="h-4 w-4 text-violet-500" aria-hidden="true" /> Nhận xét tháng{selectedLabel ? ` — ${selectedLabel}` : ""}</h3>
        <textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={4} placeholder="Viết nhận xét hoặc dùng AI gợi ý…" className="mt-2 w-full rounded-lg border border-canvas-300 bg-canvas-50 px-3 py-2 text-sm focus:border-brand-400 focus:outline-none focus:ring-2 focus:ring-brand-100" />
        {aiState === "error" ? <AiFailureNote planBlock={aiPlanBlock} fallback={aiError ?? "Không tạo được gợi ý AI. Bạn vẫn có thể tự viết."} className="mt-1 text-xs text-rose-600" /> : null}
        {savedNote ? <p className="mt-1 text-xs text-ink-500">{savedNote}</p> : null}
        <div className="mt-2 flex justify-end gap-2">
          <Button variant="secondary" onClick={aiSuggest} disabled={aiState === "loading"}>{aiState === "loading" ? "Đang tạo…" : "Tạo nhận xét bằng AI"}</Button>
          <Button onClick={saveComment} disabled={saving || !comment.trim()}>{saving ? "Đang lưu…" : "Áp dụng"}</Button>
        </div>
      </Card>

      <QuickEventModal classId={classId} students={students} groups={groups} rules={rules} open={modalOpen} onClose={() => { setModalOpen(false); load(); }} defaultScope="student" />
    </div>
  );
}
