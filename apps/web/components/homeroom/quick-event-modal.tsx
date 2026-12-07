"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { X } from "../ui/icons.js";
import { Button } from "../ui/button.js";

/**
 * Shared "Ghi nhận sự kiện nhanh" modal (docs/04 Screen 12). Records an event on
 * the ledger transactionally via the events API. Categories: achievement,
 * violation, reminder, improvement, competition. A points_delta feeds the
 * competition ledger. Applicable rules preview on the side. Nothing is
 * auto-sent to parents here — that is a separate, confirmed action.
 */
export interface QuickEventOption {
  id: string;
  label: string;
}
export interface QuickEventRule {
  id: string;
  name: string;
  category: string | null;
  allowed_scope: string;
  default_points: number;
  min_points: number | null;
  max_points: number | null;
}

const CATEGORIES: Array<{ value: string; label: string }> = [
  { value: "achievement", label: "Thành tích" },
  { value: "violation", label: "Vi phạm" },
  { value: "reminder", label: "Nhắc nhở" },
  { value: "improvement", label: "Tiến bộ" },
  { value: "competition", label: "Thi đua" },
];

export function QuickEventModal({
  classId,
  students,
  groups,
  rules,
  open,
  onClose,
  defaultScope = "student",
}: {
  classId: string;
  students: QuickEventOption[];
  groups: QuickEventOption[];
  rules: QuickEventRule[];
  open: boolean;
  onClose: () => void;
  defaultScope?: "student" | "group" | "class";
}) {
  const router = useRouter();
  const [scope, setScope] = useState<"student" | "group" | "class">(defaultScope);
  const [targetId, setTargetId] = useState("");
  const [category, setCategory] = useState("achievement");
  const [ruleId, setRuleId] = useState("");
  const [points, setPoints] = useState<string>("");
  const [severity, setSeverity] = useState("");
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The modal stays mounted while closed, so every opening starts a new event:
  // a successful save closes without clearing `submitting`, and the previous
  // event's fields must not leak into the next one.
  useEffect(() => {
    if (open) {
      setScope(defaultScope);
      setTargetId("");
      setCategory("achievement");
      setRuleId("");
      setPoints("");
      setSeverity("");
      setDescription("");
      setSubmitting(false);
      setError(null);
    }
  }, [open, defaultScope]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    if (open) document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const applicableRules = rules.filter((r) => r.allowed_scope === "both" || r.allowed_scope === scope);

  function applyRule(id: string) {
    setRuleId(id);
    const rule = rules.find((r) => r.id === id);
    if (rule) {
      setPoints(String(rule.default_points));
      if (rule.category) setCategory(mapRuleCategory(rule.category));
      setDescription(rule.name);
    }
  }

  async function submit() {
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/homeroom/events/${classId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category,
          target_scope: scope,
          student_id: scope === "student" ? targetId || null : null,
          group_id: scope === "group" ? targetId || null : null,
          rule_id: ruleId || null,
          severity: severity || null,
          points_delta: points === "" ? null : Number(points),
          description: description || null,
        }),
      });
      if (!res.ok) throw new Error("save");
      onClose();
      router.refresh();
    } catch {
      setError("Không ghi nhận được sự kiện. Vui lòng thử lại.");
      setSubmitting(false);
    }
  }

  const targetOptions = scope === "student" ? students : scope === "group" ? groups : [];
  const canSubmit = (scope === "class" || targetId !== "") && !submitting;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Ghi nhận sự kiện">
      <button type="button" aria-label="Đóng" className="absolute inset-0 bg-ink-900/40" onClick={onClose} />
      <div className="relative z-10 grid w-full max-w-2xl grid-cols-1 gap-0 overflow-hidden rounded-xl bg-canvas-50 shadow-xl md:grid-cols-3">
        <div className="col-span-2 flex flex-col gap-3 p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-ink-900">Ghi nhận sự kiện nhanh</h2>
            <button type="button" onClick={onClose} aria-label="Đóng" className="rounded p-1 text-ink-500 hover:bg-canvas-100"><X className="h-4 w-4" /></button>
          </div>

          {error ? <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p> : null}

          <div className="flex gap-2">
            {(["student", "group", "class"] as const).map((s) => (
              <button key={s} type="button" onClick={() => { setScope(s); setTargetId(""); }} className={`rounded-lg border px-3 py-1.5 text-sm ${scope === s ? "border-brand-400 bg-brand-50 text-brand-700" : "border-canvas-300 text-ink-600"}`}>
                {s === "student" ? "Học sinh" : s === "group" ? "Tổ" : "Cả lớp"}
              </button>
            ))}
          </div>

          {scope !== "class" ? (
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-medium text-ink-700">{scope === "student" ? "Chọn học sinh" : "Chọn tổ"}</span>
              <select value={targetId} onChange={(e) => setTargetId(e.target.value)} className={inputClass}>
                <option value="">— Chọn —</option>
                {targetOptions.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
              </select>
            </label>
          ) : null}

          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-medium text-ink-700">Loại sự kiện</span>
              <select value={category} onChange={(e) => setCategory(e.target.value)} className={inputClass}>
                {CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-medium text-ink-700">Điểm thi đua (+/–)</span>
              <input type="number" value={points} onChange={(e) => setPoints(e.target.value)} className={inputClass} placeholder="VD: 5 hoặc -2" />
            </label>
          </div>

          {category === "violation" ? (
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-medium text-ink-700">Mức độ</span>
              <select value={severity} onChange={(e) => setSeverity(e.target.value)} className={inputClass}>
                <option value="">— Chọn —</option>
                <option value="minor">Nhẹ</option>
                <option value="medium">Vừa</option>
                <option value="major">Nặng</option>
              </select>
            </label>
          ) : null}

          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium text-ink-700">Mô tả</span>
            <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} className={inputClass} />
          </label>

          <div className="flex justify-end gap-2 border-t border-canvas-200 pt-3">
            <Button variant="secondary" onClick={onClose}>Hủy</Button>
            <Button onClick={submit} disabled={!canSubmit}>{submitting ? "Đang lưu..." : "Ghi nhận"}</Button>
          </div>
        </div>

        <aside className="order-first flex flex-row gap-2 overflow-x-auto border-b border-canvas-200 bg-canvas-100/50 p-3 md:order-none md:flex-col md:overflow-visible md:border-b-0 md:border-l md:p-4">
          <p className="text-xs font-medium uppercase tracking-wide text-ink-500">Quy tắc áp dụng</p>
          {applicableRules.length > 0 ? (
            <ul className="flex gap-2 md:flex-col md:gap-1">
              {applicableRules.map((r) => (
                <li key={r.id}>
                  <button type="button" onClick={() => applyRule(r.id)} className={`w-full whitespace-nowrap rounded-lg border px-2 py-1.5 text-left text-xs ${ruleId === r.id ? "border-brand-400 bg-brand-50" : "border-canvas-300 hover:bg-canvas-100"}`}>
                    <span className="font-medium text-ink-800">{r.name}</span>
                    <span className={`ml-1 ${r.default_points >= 0 ? "text-emerald-600" : "text-rose-600"}`}>{r.default_points >= 0 ? "+" : ""}{r.default_points}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-ink-500">Chưa có quy tắc cho phạm vi này.</p>
          )}
        </aside>
      </div>
    </div>
  );
}

const inputClass = "w-full rounded-lg border border-canvas-300 bg-canvas-50 px-3 py-2 text-sm text-ink-900 focus:border-brand-400 focus:outline-none focus:ring-2 focus:ring-brand-100";

function mapRuleCategory(cat: string): string {
  const c = cat.toLowerCase();
  if (c.includes("vi phạm") || c.includes("nề nếp")) return "violation";
  if (c.includes("học tập") || c.includes("thành tích")) return "achievement";
  return "competition";
}
