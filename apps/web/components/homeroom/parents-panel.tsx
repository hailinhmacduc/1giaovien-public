"use client";

import { useEffect, useMemo, useState } from "react";
import { useConfirmedRows } from "./use-confirmed-rows.js";
import { Sparkles, ShieldCheck, Phone, Mail, Plus, Pencil } from "../ui/icons.js";
import { StudentAvatar } from "./student-avatar.js";
// Import the pure submodule directly (not the @soanday/domain barrel): the
// barrel re-exports queue.ts → ioredis (Node net/tls/dns), which a client
// component must not pull into its browser bundle.
import { DEFAULT_NOTIFICATION_TEMPLATES, renderNotificationTemplate, type AttendanceContextStatus } from "@soanday/domain/src/homeroom/defaults.js";
import type { ParentMessageOutput } from "@soanday/ai-contracts";
import { Card } from "../ui/card.js";
import { Button } from "../ui/button.js";
import { Chip } from "./chips.js";
import { EmptyState } from "./empty-state.js";
import { requestQueuedAi } from "../../lib/ai/poll-interactive-job.js";
import { AiFailureNote, aiPlanBlockMessage } from "./ai-failure-note.js";

/**
 * Parents & contacts panel (screen 08). Guardian directory + a message composer
 * that offers quick templates and an AI draft; the teacher edits, then confirms
 * to LOG the message. There is no transport, so a logged message is truthfully
 * shown as "Bản nháp"/"Chưa hỗ trợ gửi" — never "Đã gửi".
 */
interface GuardianRow {
  id: string;
  student_id: string;
  student_name: string;
  full_name: string;
  relationship: string | null;
  phone: string | null;
  email: string | null;
  preferred_channel: string | null;
  is_primary: boolean;
  is_emergency: boolean;
  verified_at: string | null;
}
interface LogRow {
  id: string;
  notification_type: string;
  channel: string | null;
  status: string;
  content: string | null;
  created_at: string;
}

const STATUS_CHIP: Record<string, { tone: string; label: string }> = {
  draft: { tone: "neutral", label: "Bản nháp" },
  unsupported: { tone: "warning", label: "Chưa hỗ trợ gửi" },
  queued: { tone: "info", label: "Đang chờ" },
  sent: { tone: "success", label: "Đã gửi" },
  failed: { tone: "danger", label: "Thất bại" },
};

interface GuardianDraft { id?: string; student_id: string; full_name: string; relationship: string; phone: string; email: string; is_primary: boolean }

export function ParentsPanel(props: Parameters<typeof ClassParentsPanel>[0]) {
  return <ClassParentsPanel key={props.classId} {...props} />;
}

function ClassParentsPanel({
  classId,
  initialGuardians,
  initialLogs,
  students,
  attendanceToday,
}: {
  classId: string;
  initialGuardians: GuardianRow[];
  initialLogs: LogRow[];
  students: Array<{ id: string; full_name: string; gender: string | null }>;
  attendanceToday: { date: string; byStudent: Record<string, { status: AttendanceContextStatus; reason: string | null }> };
}) {
  // Hàng phụ huynh chỉ mang student_id; tra sang danh sách lớp để avatar vẽ
  // tay đúng giới tính em đó, giống hệt ảnh ở màn Học sinh.
  const studentGenderById = useMemo(
    () => new Map(students.map((student) => [student.id, student.gender])),
    [students],
  );
  const { rows: guardians, confirm: confirmGuardian } = useConfirmedRows(initialGuardians, { url: `/api/homeroom/parents/${classId}/guardians`, field: "items" });
  const [logs, setLogs] = useState(initialLogs);
  useEffect(() => { setLogs(initialLogs); }, [initialLogs]);
  const [query, setQuery] = useState("");
  const [templateWarning, setTemplateWarning] = useState<string | null>(null);
  // Chỉ giữ id đang chọn, còn dữ liệu luôn lấy bản mới nhất: sửa số điện thoại
  // của chính người đang mở thì khung chi tiết phải đổi theo, không giữ số cũ.
  const [selectedId, setSelectedId] = useState<string | null>(initialGuardians[0]?.id ?? null);
  const selected = guardians.find((g) => g.id === selectedId) ?? guardians[0] ?? null;
  const [message, setMessage] = useState("");
  const [aiState, setAiState] = useState<"idle" | "loading" | "error">("idle");
  const [aiPlanBlock, setAiPlanBlock] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [editing, setEditing] = useState<GuardianDraft | null>(null);
  const [savingG, setSavingG] = useState(false);
  const [guardianError, setGuardianError] = useState<string | null>(null);

  async function saveGuardian() {
    if (!editing || !editing.full_name.trim() || !editing.student_id) return;
    setSavingG(true);
    setGuardianError(null);
    try {
      const res = await fetch(`/api/homeroom/parents/${classId}/guardians`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          studentId: editing.student_id,
          guardianId: editing.id,
          patch: {
            full_name: editing.full_name.trim(),
            relationship: editing.relationship || null,
            phone: editing.phone || null,
            email: editing.email || null,
            is_primary: editing.is_primary,
          },
        }),
      });
      if (!res.ok) throw new Error("save_failed");
      const { guardian } = await res.json();
      if (!guardian?.id) throw new Error("missing_guardian");
      confirmGuardian({ ...guardian, student_name: students.find((student) => student.id === guardian.student_id)?.full_name ?? "Học sinh" });
      setEditing((current) => current === editing ? null : current);
    } catch {
      setGuardianError("Không lưu được phụ huynh. Vui lòng thử lại.");
    } finally {
      setSavingG(false);
    }
  }

  const filtered = useMemo(
    () => guardians.filter((g) => (g.student_name + g.full_name + (g.phone ?? "")).toLowerCase().includes(query.toLowerCase())),
    [guardians, query],
  );

  function applyTemplate(key: string) {
    const attendance = selected?.student_id ? attendanceToday.byStudent[selected.student_id] : undefined;
    const rendered = renderNotificationTemplate(key, {
      name: selected?.student_name ?? "em",
      date: attendanceToday.date,
      attendanceStatus: attendance?.status ?? null,
      reason: attendance?.reason ?? null,
    });
    // Mẫu nghỉ học/đi muộn phải khớp sổ điểm danh; nếu không, cảnh báo thay vì
    // điền sẵn một câu sai để giáo viên bấm gửi.
    setTemplateWarning(rendered.blocked);
    if (!rendered.blocked) setMessage(rendered.body);
  }

  async function aiDraft(messageType: string) {
    if (!selected) return;
    setAiState("loading");
    try {
      const { draft } = await requestQueuedAi<{ draft: ParentMessageOutput }>(`/api/homeroom/parents/${classId}/draft-message`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message_type: messageType, student_display_name: selected.student_name, facts: {} }),
      });
      setMessage(draft.message);
      setAiState("idle");
    } catch (error) {
      setAiPlanBlock(aiPlanBlockMessage(error));
      setAiState("error");
    }
  }

  async function confirmLog() {
    if (!selected || !message.trim()) return;
    setSaving(true);
    setNote(null);
    try {
      const res = await fetch(`/api/homeroom/parents/${classId}/notifications`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          studentId: selected.student_id,
          guardianId: selected.id,
          notificationType: "general",
          channel: selected.preferred_channel,
          content: message,
        }),
      });
      if (!res.ok) throw new Error();
      const { log } = await res.json();
      setLogs((prev) => [log, ...prev]);
      setNote(selected.preferred_channel ? "Đã lưu bản nháp thông báo (hệ thống chưa tích hợp kênh gửi)." : "Đã lưu — chưa có kênh gửi được hỗ trợ.");
      setMessage("");
    } catch {
      setNote("Không lưu được thông báo.");
    }
    setSaving(false);
  }

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
      {/* Guardian directory */}
      <Card className="lg:col-span-1">
        <div className="mb-3 flex items-center gap-2">
          <input
            value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Tìm phụ huynh / học sinh…"
            className="w-full rounded-lg border border-canvas-300 px-3 py-2 text-sm"
          />
          <button
            type="button"
            onClick={() => setEditing({ student_id: students[0]?.id ?? "", full_name: "", relationship: "", phone: "", email: "", is_primary: true })}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-brand-500 px-2.5 py-2 text-sm font-medium text-white hover:bg-brand-600"
          >
            <Plus className="h-4 w-4" /> Thêm
          </button>
        </div>
        {guardians.length === 0 ? (
          <p className="py-6 text-center text-sm text-ink-500">Chưa có phụ huynh. Bấm “Thêm” để liên kết phụ huynh với học sinh.</p>
        ) : (
          <ul className="max-h-[28rem] space-y-1 overflow-y-auto">
            {filtered.map((g) => (
              <li key={g.id}>
                <button
                  type="button" onClick={() => setSelectedId(g.id)}
                  className={`flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm ${selected?.id === g.id ? "border-brand-300 bg-brand-50" : "border-transparent hover:bg-canvas-100"}`}
                >
                  <StudentAvatar seed={g.student_id} name={g.student_name} gender={studentGenderById.get(g.student_id) ?? null} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between">
                      <span className="truncate font-medium text-ink-800">{g.student_name}</span>
                      {g.is_emergency ? <Chip tone="danger">Khẩn cấp</Chip> : g.is_primary ? <Chip tone="info">Chính</Chip> : null}
                    </span>
                    <span className="block truncate text-xs text-ink-500">{g.full_name}{g.relationship ? ` · ${g.relationship}` : ""}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {/* Composer + detail */}
      <div className="flex flex-col gap-4 lg:col-span-2">
        {selected ? (
          <Card>
            <div className="flex items-start justify-between">
              <div>
                <p className="text-base font-semibold text-ink-900">{selected.full_name}</p>
                <p className="text-sm text-ink-500">PH em {selected.student_name}{selected.relationship ? ` · ${selected.relationship}` : ""}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {selected.verified_at ? <Chip tone="success"><ShieldCheck className="h-3 w-3" /> Đã xác minh</Chip> : <Chip tone="neutral">Chưa xác minh</Chip>}
                <button
                  type="button"
                  onClick={() => setEditing({ id: selected.id, student_id: selected.student_id, full_name: selected.full_name, relationship: selected.relationship ?? "", phone: selected.phone ?? "", email: selected.email ?? "", is_primary: selected.is_primary })}
                  className="inline-flex items-center gap-1 rounded-lg border border-canvas-300 px-2 py-1 text-xs text-ink-600 hover:bg-canvas-100"
                >
                  <Pencil className="h-3.5 w-3.5" /> Sửa
                </button>
              </div>
            </div>
            <div className="mt-2 flex flex-wrap gap-3 text-sm text-ink-600">
              {selected.phone ? <span className="inline-flex items-center gap-1"><Phone className="h-4 w-4" /> {selected.phone}</span> : null}
              {selected.email ? <span className="inline-flex items-center gap-1"><Mail className="h-4 w-4" /> {selected.email}</span> : null}
              {selected.preferred_channel ? <Chip tone="info">Kênh: {selected.preferred_channel}</Chip> : <Chip tone="warning">Chưa có kênh gửi</Chip>}
            </div>

            <div className="mt-4">
              <p className="mb-1 text-sm font-medium text-ink-700">Mẫu nhanh</p>
              <div className="flex flex-wrap gap-2">
                {DEFAULT_NOTIFICATION_TEMPLATES.map((t) => (
                  <button key={t.key} type="button" onClick={() => applyTemplate(t.key)} className="rounded-full border border-canvas-300 px-3 py-1 text-xs text-ink-600 hover:bg-canvas-100">{t.label}</button>
                ))}
              </div>
              {templateWarning ? <p role="alert" className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">{templateWarning}</p> : null}
            </div>

            <div className="mt-3 flex items-center justify-between">
              <span className="text-sm font-medium text-ink-700">Nội dung</span>
              <Button variant="secondary" onClick={() => aiDraft("general")} disabled={aiState === "loading"}>
                <Sparkles className="h-4 w-4 text-violet-500" /> {aiState === "loading" ? "Đang soạn…" : "AI soạn nháp"}
              </Button>
            </div>
            {aiState === "error" ? <AiFailureNote planBlock={aiPlanBlock} fallback="Không tạo được bản nháp AI. Bạn vẫn có thể tự soạn." className="mt-1 text-xs text-rose-600" /> : null}
            <textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={5} className="mt-1 w-full rounded-lg border border-canvas-300 px-3 py-2 text-sm" placeholder="Soạn nội dung gửi phụ huynh…" />

            <div className="mt-3 flex items-center justify-between">
              {note ? <span className="text-sm text-ink-600" role="status">{note}</span> : <span />}
              <Button onClick={confirmLog} disabled={!message.trim() || saving}>{saving ? "Đang lưu…" : "Xác nhận & lưu"}</Button>
            </div>
          </Card>
        ) : null}

        {/* Notification log */}
        <Card>
          <h2 className="text-base font-semibold text-ink-900">Lịch sử thông báo</h2>
          {logs.length === 0 ? (
            <p className="mt-3 text-sm text-ink-500">Chưa có thông báo nào.</p>
          ) : (
            <ul className="mt-3 space-y-2">
              {logs.map((l) => {
                const s = STATUS_CHIP[l.status] ?? { tone: "neutral", label: l.status };
                return (
                  <li key={l.id} className="flex items-start justify-between gap-3 text-sm">
                    <span className="text-ink-700">{l.content?.slice(0, 80) ?? l.notification_type}</span>
                    <span className="flex shrink-0 items-center gap-2">
                      <Chip tone={s.tone}>{s.label}</Chip>
                      <span className="text-xs text-ink-400">{new Date(l.created_at).toLocaleDateString("vi-VN")}</span>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>

      {editing ? (
        <div className="fixed inset-0 z-40 flex items-center justify-center p-4" role="dialog" aria-label="Thông tin phụ huynh">
          <button className="absolute inset-0 bg-ink-900/40" aria-label="Đóng" onClick={() => setEditing(null)} />
          <Card className="relative z-10 w-full max-w-md">
            <h2 className="text-base font-semibold text-ink-900">{editing.id ? "Sửa phụ huynh" : "Thêm phụ huynh"}</h2>
            <div className="mt-3 space-y-2 text-sm">
              {!editing.id ? (
                <label className="block">
                  <span className="text-ink-600">Học sinh</span>
                  <select value={editing.student_id} onChange={(e) => setEditing({ ...editing, student_id: e.target.value })} className="mt-1 w-full rounded-lg border border-canvas-300 px-3 py-2">
                    {students.map((s) => <option key={s.id} value={s.id}>{s.full_name}</option>)}
                  </select>
                </label>
              ) : null}
              <input value={editing.full_name} onChange={(e) => setEditing({ ...editing, full_name: e.target.value })} placeholder="Họ tên phụ huynh *" className="w-full rounded-lg border border-canvas-300 px-3 py-2" />
              <div className="grid grid-cols-2 gap-2">
                <input value={editing.relationship} onChange={(e) => setEditing({ ...editing, relationship: e.target.value })} placeholder="Quan hệ (Bố/Mẹ...)" className="rounded-lg border border-canvas-300 px-3 py-2" />
                <input value={editing.phone} onChange={(e) => setEditing({ ...editing, phone: e.target.value })} placeholder="Số điện thoại" className="rounded-lg border border-canvas-300 px-3 py-2" />
              </div>
              <input value={editing.email} onChange={(e) => setEditing({ ...editing, email: e.target.value })} placeholder="Email" className="w-full rounded-lg border border-canvas-300 px-3 py-2" />
              <label className="flex items-center gap-2 text-ink-600">
                <input type="checkbox" checked={editing.is_primary} onChange={(e) => setEditing({ ...editing, is_primary: e.target.checked })} /> Liên hệ chính
              </label>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              {guardianError ? <p role="alert" className="text-sm text-rose-600">{guardianError}</p> : null}
              <Button variant="secondary" onClick={() => setEditing(null)}>Hủy</Button>
              <Button onClick={saveGuardian} disabled={savingG || !editing.full_name.trim() || !editing.student_id}>{savingG ? "Đang lưu…" : "Lưu"}</Button>
            </div>
          </Card>
        </div>
      ) : null}
    </div>
  );
}
