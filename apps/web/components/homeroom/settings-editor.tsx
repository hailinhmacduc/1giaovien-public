"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { invalidateHomeroomClasses } from "../../lib/client-data/invalidation.js";
import { Trophy, Bell, Tag, MessageSquare, Send, ShieldCheck, Sparkles, Trash2, AlertTriangle } from "../ui/icons.js";
import { Card } from "../ui/card.js";
import { Button } from "../ui/button.js";
import { Modal, ModalField, ConfirmDialog, modalInputClass } from "../ui/modal.js";
import { Chip } from "./chips.js";

/**
 * Module settings editor (docs/04 Screen 16). Each group persists to the
 * settings API; the "Ảnh hưởng cấu hình" panel spells out which screens each
 * group feeds (alert thresholds → risk engine, competition rules → quick-event
 * modal). Changes are saved at class scope by default (org default still shows
 * as the fallback source).
 */

interface RuleRow {
  id: string;
  name: string;
  category: string | null;
  allowed_scope: string;
  default_points: number;
  enabled: boolean;
  class_id: string | null;
}
interface EffectiveSetting { key: string; value: unknown; source: string; version: number }

const SCOPE_OPTIONS = [
  { value: "student", label: "Cá nhân học sinh" },
  { value: "group", label: "Tổ / nhóm" },
  { value: "both", label: "Cả hai" },
] as const;

const SCOPE_LABEL: Record<string, string> = {
  student: "Cá nhân",
  group: "Tổ / nhóm",
  both: "Cá nhân & tổ",
};

const EMPTY_RULE_DRAFT = { name: "", points: "5", scope: "both" as string };

/** One-tap presets so the common rules don't have to be typed out. */
const QUICK_RULE_PRESETS = [
  { name: "Điểm 10", points: 5 },
  { name: "Phát biểu xây dựng bài", points: 2 },
  { name: "Việc tốt", points: 3 },
  { name: "Đi muộn", points: -2 },
  { name: "Quên bài / không làm bài", points: -3 },
] as const;

const GROUPS = [
  { id: "competition", label: "Quy tắc thi đua", icon: Trophy },
  { id: "alerts", label: "Ngưỡng cảnh báo", icon: Bell },
  { id: "events", label: "Loại sự kiện", icon: Tag },
  { id: "comments", label: "Mẫu nhận xét", icon: MessageSquare },
  { id: "notifications", label: "Thông báo phụ huynh", icon: Send },
  { id: "permissions", label: "Phân quyền", icon: ShieldCheck },
  { id: "danger", label: "Xóa lớp", icon: Trash2 },
] as const;

export function SettingsEditor({
  classId,
  className,
  initialSettings,
  initialRules,
}: {
  classId: string;
  className: string;
  initialSettings: Record<string, EffectiveSetting>;
  initialRules: RuleRow[];
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [group, setGroup] = useState<(typeof GROUPS)[number]["id"]>("competition");
  const [rules, setRules] = useState<RuleRow[]>(initialRules);
  const [thresholds, setThresholds] = useState(
    (initialSettings.alert_thresholds?.value as Record<string, number>) ?? { watch: 30, medium: 50, high: 70, critical: 85 },
  );
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [confirmName, setConfirmName] = useState("");
  const [archiving, setArchiving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [ruleModalOpen, setRuleModalOpen] = useState(false);
  const [ruleDraft, setRuleDraft] = useState(EMPTY_RULE_DRAFT);
  const [ruleSaving, setRuleSaving] = useState(false);
  const [ruleError, setRuleError] = useState<string | null>(null);
  const [ruleToDelete, setRuleToDelete] = useState<RuleRow | null>(null);
  const [ruleDeleting, setRuleDeleting] = useState(false);

  const confirmPhrase = `Lớp ${className}`;

  async function archiveClass() {
    setArchiving(true);
    try {
      const res = await fetch(`/api/homeroom/classes/${classId}`, { method: "DELETE" });
      if (!res.ok) throw new Error();
      await invalidateHomeroomClasses(queryClient);
      router.replace("/so-chu-nhiem");
      router.refresh();
    } catch {
      setToast("Lưu trữ lớp thất bại");
      setArchiving(false);
    }
  }

  async function deleteClass() {
    if (confirmName.trim() !== confirmPhrase.trim()) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/homeroom/classes/${classId}?permanent=1`, { method: "DELETE" });
      if (!res.ok) throw new Error();
      await invalidateHomeroomClasses(queryClient);
      // Class is gone — leave the (now-dead) class routes for the landing page.
      router.replace("/so-chu-nhiem");
      router.refresh();
    } catch {
      setToast("Xóa lớp thất bại");
      setDeleting(false);
    }
  }

  async function saveThresholds() {
    setSaving(true);
    try {
      const res = await fetch(`/api/homeroom/settings/${classId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: "alert_thresholds", value: thresholds, scope: "class" }),
      });
      if (!res.ok) throw new Error();
      setToast("Đã lưu ngưỡng cảnh báo");
      router.refresh();
    } catch {
      setToast("Lưu thất bại");
    } finally {
      setSaving(false);
    }
  }

  async function addRule() {
    const name = ruleDraft.name.trim();
    if (!name) {
      setRuleError("Nhập tên quy tắc.");
      return;
    }
    const default_points = Number(ruleDraft.points);
    if (!Number.isFinite(default_points) || default_points === 0) {
      setRuleError("Điểm phải là số khác 0 (ví dụ 5 hoặc -2).");
      return;
    }
    setRuleError(null);
    setRuleSaving(true);
    try {
      const res = await fetch(`/api/homeroom/settings/${classId}/competition-rules`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, default_points, allowed_scope: ruleDraft.scope, class_scoped: true }),
      });
      if (!res.ok) throw new Error();
      const { id } = await res.json();
      setRules((prev) => [...prev, { id, name, category: null, allowed_scope: ruleDraft.scope, default_points, enabled: true, class_id: classId }]);
      setRuleModalOpen(false);
      setRuleDraft(EMPTY_RULE_DRAFT);
      setToast("Đã thêm quy tắc thi đua");
    } catch {
      setRuleError("Không thêm được quy tắc. Thử lại nhé.");
    } finally {
      setRuleSaving(false);
    }
  }

  async function deleteRule(id: string) {
    setRuleDeleting(true);
    try {
      const res = await fetch(`/api/homeroom/settings/${classId}/competition-rules?id=${id}`, { method: "DELETE" });
      if (res.ok) {
        setRules((prev) => prev.filter((r) => r.id !== id));
        setToast("Đã xóa quy tắc");
      } else {
        setToast("Xóa quy tắc thất bại");
      }
    } finally {
      setRuleDeleting(false);
      setRuleToDelete(null);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-semibold text-ink-900">Cài đặt Sổ chủ nhiệm</h1>
          <p className="text-sm text-ink-500">Thiết lập quy tắc, mẫu dữ liệu và ngưỡng cảnh báo cho lớp.</p>
        </div>
        {toast ? <Chip tone="info">{toast}</Chip> : null}
      </header>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[200px_1fr_260px]">
        {/* Group nav */}
        <nav aria-label="Nhóm cài đặt">
          <ul className="flex flex-row flex-wrap gap-1 lg:flex-col">
            {GROUPS.map((g) => {
              const Icon = g.icon;
              const active = group === g.id;
              return (
                <li key={g.id}>
                  <button
                    type="button"
                    onClick={() => setGroup(g.id)}
                    aria-current={active ? "true" : undefined}
                    className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm ${active ? "bg-brand-50 text-brand-700" : "text-ink-600 hover:bg-canvas-100"}`}
                  >
                    <Icon className="h-4 w-4" aria-hidden="true" /> {g.label}
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>

        {/* Group body */}
        <div className="flex flex-col gap-4">
          {group === "competition" ? (
            <Card>
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-ink-900">Quy tắc cộng/trừ điểm</h2>
                <Button
                  variant="secondary"
                  onClick={() => {
                    setRuleDraft(EMPTY_RULE_DRAFT);
                    setRuleError(null);
                    setRuleModalOpen(true);
                  }}
                >
                  + Thêm quy tắc
                </Button>
              </div>
              <table className="mt-3 w-full text-sm">
                <thead>
                  <tr className="text-left text-ink-500">
                    <th className="py-1 font-medium">Tên quy tắc</th>
                    <th className="py-1 font-medium">Phạm vi</th>
                    <th className="py-1 font-medium text-right">Điểm</th>
                    <th className="py-1"></th>
                  </tr>
                </thead>
                <tbody>
                  {rules.length === 0 ? (
                    <tr><td colSpan={4} className="py-3 text-ink-400">Chưa có quy tắc nào.</td></tr>
                  ) : rules.map((r) => (
                    <tr key={r.id} className="border-t border-canvas-200">
                      <td className="py-2 text-ink-800">{r.name}</td>
                      <td className="py-2 text-ink-500">{SCOPE_LABEL[r.allowed_scope] ?? r.allowed_scope}</td>
                      <td className={`py-2 text-right font-medium ${r.default_points < 0 ? "text-rose-600" : "text-emerald-600"}`}>{r.default_points > 0 ? `+${r.default_points}` : r.default_points}</td>
                      <td className="py-2 text-right"><button className="text-xs text-rose-600 hover:underline" onClick={() => setRuleToDelete(r)}>Xóa</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          ) : null}

          {group === "alerts" ? (
            <Card>
              <h2 className="text-base font-semibold text-ink-900">Ngưỡng cảnh báo học sinh cần chú ý</h2>
              <p className="mt-1 text-sm text-ink-500">Điểm rủi ro (0–100) để phân mức. Áp dụng cho engine tính rủi ro.</p>
              <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                {(["watch", "medium", "high", "critical"] as const).map((k) => (
                  <label key={k} className="flex flex-col gap-1 text-sm">
                    <span className="font-medium text-ink-700">{{ watch: "Theo dõi", medium: "Cảnh báo", high: "Cao", critical: "Rất cao" }[k]}</span>
                    <input
                      type="number" min={0} max={100} value={thresholds[k] ?? 0}
                      onChange={(e) => setThresholds((prev) => ({ ...prev, [k]: Number(e.target.value) }))}
                      className="rounded-lg border border-canvas-300 px-2 py-1"
                    />
                  </label>
                ))}
              </div>
              <div className="mt-4">
                <Button onClick={saveThresholds} disabled={saving}>{saving ? "Đang lưu…" : "Lưu thay đổi"}</Button>
                <span className="ml-2 text-xs text-ink-400">Nguồn hiện tại: {initialSettings.alert_thresholds?.source ?? "system"}</span>
              </div>
            </Card>
          ) : null}

          {group === "events" ? (
            <SettingListCard title="Loại sự kiện được phép ghi nhận" items={(initialSettings.event_types?.value as Array<{ label: string; category: string }>)?.map((e) => `${e.label} (${e.category})`) ?? []} />
          ) : null}
          {group === "comments" ? (
            <SettingListCard title="Mẫu nhận xét" items={(initialSettings.comment_templates?.value as Array<{ label: string }>)?.map((e) => e.label) ?? []} />
          ) : null}
          {group === "notifications" ? (
            <SettingListCard title="Thông báo phụ huynh mặc định" items={(initialSettings.notification_templates?.value as Array<{ label: string }>)?.map((e) => e.label) ?? []} />
          ) : null}
          {group === "permissions" ? (
            <Card>
              <h2 className="text-base font-semibold text-ink-900">Phân quyền người dùng</h2>
              <ul className="mt-3 space-y-2 text-sm text-ink-700">
                <li><strong>Giáo viên chủ nhiệm (GVCN):</strong> Toàn quyền quản lý lớp.</li>
                <li><strong>Giáo viên bộ môn:</strong> Xem lớp, ghi điểm/sự kiện theo môn được phân công.</li>
                <li><strong>Admin nhà trường:</strong> Toàn quyền cấu hình trong tổ chức.</li>
              </ul>
              <p className="mt-3 text-xs text-ink-400">Ánh xạ theo vai trò tổ chức hiện có (owner/admin/teacher). RLS thực thi ở cơ sở dữ liệu.</p>
            </Card>
          ) : null}

          {group === "danger" ? (
            <Card className="border-rose-200 bg-rose-50/40">
              <h2 className="text-base font-semibold text-ink-900">Lưu trữ lớp</h2>
              <p className="mt-2 text-sm text-ink-600">Đánh dấu lớp là đã lưu trữ và giữ nguyên lịch sử để tra cứu.</p>
              <div className="mt-3 border-b border-rose-200 pb-5">
                <Button variant="secondary" onClick={archiveClass} disabled={archiving || deleting}>{archiving ? "Đang lưu trữ…" : "Lưu trữ lớp"}</Button>
              </div>
              <h2 className="flex items-center gap-2 text-base font-semibold text-rose-700">
                <AlertTriangle className="h-5 w-5" aria-hidden="true" /> Xóa lớp vĩnh viễn
              </h2>
              <p className="mt-2 text-sm text-ink-600">
                Dùng khi lớp <strong>{confirmPhrase}</strong> được tạo nhầm. Thao tác này
                <strong> không thể hoàn tác</strong>: toàn bộ dữ liệu của lớp (học sinh trong lớp,
                điểm danh, điểm số, sự kiện, thi đua…) sẽ bị xóa. Hồ sơ học sinh cấp trường vẫn được giữ.
              </p>
              <label className="mt-4 flex flex-col gap-1 text-sm">
                <span className="font-medium text-ink-700">
                  Gõ đúng tên lớp <span className="font-mono text-rose-600">{confirmPhrase}</span> để xác nhận:
                </span>
                <input
                  type="text"
                  value={confirmName}
                  onChange={(e) => setConfirmName(e.target.value)}
                  placeholder={confirmPhrase}
                  className="max-w-sm rounded-lg border border-rose-300 px-3 py-2 focus:border-rose-500 focus:outline-none focus:ring-2 focus:ring-rose-200"
                  aria-label="Xác nhận tên lớp để xóa"
                />
              </label>
              <div className="mt-4">
                <Button
                  variant="danger"
                  onClick={deleteClass}
                  disabled={deleting || confirmName.trim() !== confirmPhrase.trim()}
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" /> {deleting ? "Đang xóa…" : "Xóa lớp vĩnh viễn"}
                </Button>
              </div>
            </Card>
          ) : null}
        </div>

        {/* Impact preview */}
        <aside>
          <Card className="border-brand-200 bg-brand-50/40">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-ink-900"><Sparkles className="h-4 w-4 text-brand-500" aria-hidden="true" /> Ảnh hưởng cấu hình</h2>
            <p className="mt-2 text-xs text-ink-500">Các thiết lập này áp dụng cho toàn bộ chức năng liên quan.</p>
            <ul className="mt-3 space-y-2 text-xs text-ink-600">
              <li><strong>Ngưỡng cảnh báo</strong> → Học sinh cần chú ý (engine rủi ro).</li>
              <li><strong>Quy tắc thi đua</strong> → Ghi nhận sự kiện & bảng thi đua.</li>
              <li><strong>Mẫu nhận xét</strong> → Rèn luyện & nhận xét tháng.</li>
              <li><strong>Thông báo phụ huynh</strong> → Màn phụ huynh & liên hệ.</li>
            </ul>
          </Card>
        </aside>
      </div>

      {ruleModalOpen ? (
        <Modal
          title="Thêm quy tắc thi đua"
          description="Quy tắc dùng khi ghi nhận sự kiện và tính bảng thi đua của lớp."
          icon={<span className="flex h-8 w-8 items-center justify-center rounded-full bg-brand-50"><Trophy className="h-5 w-5 text-brand-500" aria-hidden="true" /></span>}
          onClose={() => setRuleModalOpen(false)}
          onSubmit={addRule}
          footer={
            <>
              <Button variant="secondary" onClick={() => setRuleModalOpen(false)}>Huỷ</Button>
              <Button type="submit" disabled={ruleSaving}>{ruleSaving ? "Đang lưu…" : "Thêm quy tắc"}</Button>
            </>
          }
        >
          <div className="flex flex-col gap-4">
            <ModalField label="Tên quy tắc">
              <input
                value={ruleDraft.name}
                onChange={(e) => setRuleDraft((prev) => ({ ...prev, name: e.target.value }))}
                placeholder="Ví dụ: Phát biểu xây dựng bài"
                className={modalInputClass}
                maxLength={120}
              />
            </ModalField>
            <div className="grid gap-4 sm:grid-cols-2">
              <ModalField label="Điểm mặc định" hint="Số dương để cộng, số âm để trừ.">
                <input
                  type="number"
                  step={1}
                  value={ruleDraft.points}
                  onChange={(e) => setRuleDraft((prev) => ({ ...prev, points: e.target.value }))}
                  className={modalInputClass}
                />
              </ModalField>
              <ModalField label="Phạm vi áp dụng">
                <select
                  value={ruleDraft.scope}
                  onChange={(e) => setRuleDraft((prev) => ({ ...prev, scope: e.target.value }))}
                  className={modalInputClass}
                >
                  {SCOPE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </ModalField>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <span className="text-xs text-ink-400">Gợi ý nhanh:</span>
              {QUICK_RULE_PRESETS.map((p) => (
                <button
                  key={p.name}
                  type="button"
                  onClick={() => setRuleDraft((prev) => ({ ...prev, name: p.name, points: String(p.points) }))}
                  className="rounded-full border border-canvas-300 px-2.5 py-0.5 text-xs text-ink-600 transition hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700"
                >
                  {p.name} ({p.points > 0 ? `+${p.points}` : p.points})
                </button>
              ))}
            </div>
            {ruleError ? <p className="text-sm text-rose-600" role="alert">{ruleError}</p> : null}
          </div>
        </Modal>
      ) : null}

      {ruleToDelete ? (
        <ConfirmDialog
          title="Xóa quy tắc thi đua?"
          message={<>Quy tắc <strong>“{ruleToDelete.name}”</strong> sẽ không còn xuất hiện khi ghi nhận sự kiện. Các sự kiện đã ghi trước đó vẫn được giữ.</>}
          confirmLabel="Xóa quy tắc"
          busy={ruleDeleting}
          onConfirm={() => deleteRule(ruleToDelete.id)}
          onCancel={() => setRuleToDelete(null)}
        />
      ) : null}
    </div>
  );
}

function SettingListCard({ title, items }: { title: string; items: string[] }) {
  return (
    <Card>
      <h2 className="text-base font-semibold text-ink-900">{title}</h2>
      {items.length === 0 ? (
        <p className="mt-3 text-sm text-ink-400">Chưa có mục nào.</p>
      ) : (
        <ul className="mt-3 space-y-1 text-sm text-ink-700">
          {items.map((it, i) => <li key={i} className="border-t border-canvas-100 py-1.5 first:border-0">{it}</li>)}
        </ul>
      )}
    </Card>
  );
}
