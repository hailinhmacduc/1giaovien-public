"use client";

import React from "react";
import {
  DEFAULT_PERIOD_PLAN,
  MAX_PERIODS_PER_DAY,
  TIMETABLE_SESSIONS,
  TIMETABLE_SESSION_LABELS,
  planPeriods,
  relabelBySession,
  sessionFromStartTime,
  type PeriodPlanInput,
  type TimetablePeriod,
  type TimetableSession,
} from "@soanday/domain";
import { TimetableSheet } from "./sheet-shell.js";
import { Trash2 } from "../ui/icons.js";

/**
 * Cài đặt bảng tiết: máy sinh nhanh, rồi sửa tay từng tiết.
 *
 * Hai tầng vì thực tế cần cả hai. Máy sinh trả lời đúng câu giáo viên biết —
 * "một tiết 40 phút, sáng 6 tiết vào lúc 6h45" — nhưng không trường nào nghỉ
 * đều tăm tắp, nên phải sửa được từng dòng sau đó.
 *
 * CẠM BẪY phải tôn trọng: `timetable_entries.period_id` mang khoá ngoại
 * `ON DELETE CASCADE`. Bớt số tiết là XOÁ THẬT những tiết dạy đang nằm ở đó.
 * API chặn sẵn bằng 409 `drop_requires_confirmation` kèm số tiết dạy sẽ mất;
 * hộp này phải hiện con số đó ra và bắt xác nhận, tuyệt đối không tự gửi lại
 * kèm `confirmDrop` cho xong việc.
 */

type Draft = Omit<TimetablePeriod, "id">;

const FIELD =
  "min-h-[2.75rem] w-full rounded-xl border border-soft bg-white px-3 py-2 text-base text-ink-900 outline-none focus:ring-2 focus:ring-brand-500 sm:min-h-0 sm:rounded-lg sm:text-sm";
const LABEL = "mb-1 block text-xs font-semibold text-ink-700";

/**
 * Dạng ĐANG GÕ của phần "Tạo nhanh": mọi ô số giữ nguyên chuỗi người dùng nhập.
 *
 * Bản trước kẹp biên ngay trong `onChange`, và đó là lỗi thật: muốn đổi 45 thành
 * 40 thì phải xoá rồi gõ "4" — mà "4" < 20 nên bị kẹp thành 20 ngay giữa chừng;
 * gõ nốt số 0 thành "200" thì kẹp xuống 120. Người dùng không bao giờ đến được
 * số của mình. Kẹp biên chỉ đúng lúc DÙNG con số, không phải ở từng phím gõ.
 */
interface PlanForm {
  lessonMinutes: string;
  shortBreakMinutes: string;
  longBreakMinutes: string;
  longBreakAfterPeriod: string;
  sessions: Record<TimetableSession, { periods: string; startTime: string }>;
}

function clampInt(value: string, min: number, max: number, fallback: number): number {
  const parsed = Number.parseInt(value, 10);
  if (Number.isNaN(parsed)) return fallback;
  return Math.min(Math.max(parsed, min), max);
}

function formFromPlan(plan: PeriodPlanInput): PlanForm {
  const sessionOf = (session: TimetableSession) => ({
    periods: String(plan.sessions[session].periods),
    startTime: plan.sessions[session].startTime,
  });
  return {
    lessonMinutes: String(plan.lessonMinutes),
    shortBreakMinutes: String(plan.shortBreakMinutes),
    longBreakMinutes: String(plan.longBreakMinutes),
    longBreakAfterPeriod: String(plan.longBreakAfterPeriod),
    sessions: { morning: sessionOf("morning"), afternoon: sessionOf("afternoon"), evening: sessionOf("evening") },
  };
}

/** Quy đổi sang số và kẹp biên — chỉ gọi khi bấm "Tạo lại bảng tiết". */
function planFromForm(form: PlanForm): PeriodPlanInput {
  const base = DEFAULT_PERIOD_PLAN;
  const sessionOf = (session: TimetableSession) => ({
    periods: clampInt(form.sessions[session].periods, 0, MAX_PERIODS_PER_DAY, base.sessions[session].periods),
    startTime: form.sessions[session].startTime || base.sessions[session].startTime,
  });
  return {
    lessonMinutes: clampInt(form.lessonMinutes, 20, 120, base.lessonMinutes),
    shortBreakMinutes: clampInt(form.shortBreakMinutes, 0, 60, base.shortBreakMinutes),
    longBreakMinutes: clampInt(form.longBreakMinutes, 0, 120, base.longBreakMinutes),
    longBreakAfterPeriod: clampInt(form.longBreakAfterPeriod, 0, 10, base.longBreakAfterPeriod),
    sessions: { morning: sessionOf("morning"), afternoon: sessionOf("afternoon"), evening: sessionOf("evening") },
  };
}

/**
 * Giữ bảng luôn nhất quán sau mỗi lần sửa: xếp theo giờ, suy buổi từ giờ, rồi
 * đánh lại số tiết trong từng buổi. Nhờ vậy kéo một tiết sáng sang 13h là nó tự
 * nhảy xuống nhóm buổi chiều và mang số đúng, không cần ô chọn buổi riêng.
 */
function normalizeDrafts(drafts: Draft[]): Draft[] {
  const ordered = [...drafts]
    .sort((left, right) => left.startTime.localeCompare(right.startTime))
    .map((draft, index) => ({
      ...draft,
      position: index + 1,
      session: sessionFromStartTime(draft.startTime),
    }));
  return relabelBySession(ordered);
}

export function PeriodSettingsDialog({
  periods, onClose, onSaved,
}: {
  periods: TimetablePeriod[];
  onClose: () => void;
  /** Gọi sau khi ghi thành công, để màn hình nạp lại bộ tiết mới. */
  onSaved: () => void;
}) {
  const rootRef = React.useRef<HTMLDivElement>(null);
  const [form, setForm] = React.useState<PlanForm>(() => formFromPlan(DEFAULT_PERIOD_PLAN));
  const [drafts, setDrafts] = React.useState<Draft[]>(() =>
    periods.map(({ id: _id, ...rest }) => rest),
  );
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  /** Đặt khi API trả 409: số tiết dạy sẽ mất nếu vẫn ghi. */
  const [dropWarning, setDropWarning] = React.useState<{ positions: number[]; entries: number } | null>(null);

  React.useEffect(() => {
    rootRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const setSession = (session: TimetableSession, patch: Partial<{ periods: string; startTime: string }>) =>
    setForm((current) => ({
      ...current,
      sessions: { ...current.sessions, [session]: { ...current.sessions[session], ...patch } },
    }));

  const regenerate = () => {
    setDropWarning(null);
    setError(null);
    setDrafts(planPeriods(planFromForm(form)));
  };

  const patchDraft = (index: number, patch: Partial<Draft>) => {
    setDropWarning(null);
    setDrafts((current) => normalizeDrafts(current).map((draft, at) => (at === index ? { ...draft, ...patch } : draft)));
  };

  const removeDraft = (index: number) => {
    setDropWarning(null);
    setDrafts((current) => normalizeDrafts(normalizeDrafts(current).filter((_, at) => at !== index)));
  };

  async function save(confirmDrop: boolean) {
    setSaving(true);
    setError(null);
    try {
      const body = { periods: normalizeDrafts(drafts), ...(confirmDrop ? { confirmDrop: true } : {}) };
      const response = await fetch("/api/timetable/periods", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });

      if (response.status === 409) {
        const payload = (await response.json().catch(() => null)) as
          { droppedPositions?: number[]; affectedEntries?: number } | null;
        setDropWarning({
          positions: payload?.droppedPositions ?? [],
          entries: payload?.affectedEntries ?? 0,
        });
        return;
      }
      if (!response.ok) {
        setError("Không lưu được bảng tiết. Vui lòng thử lại.");
        return;
      }
      onSaved();
    } catch {
      setError("Không kết nối được máy chủ. Vui lòng thử lại.");
    } finally {
      setSaving(false);
    }
  }

  const normalized = normalizeDrafts(drafts);
  const invalid = normalized.find((draft) => draft.endTime <= draft.startTime);
  const canSave = normalized.length > 0 && !invalid && !saving;

  const footer = (
    <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
      <button type="button" onClick={onClose}
              className="min-h-[2.75rem] rounded-xl px-4 text-sm font-medium text-ink-500 transition hover:bg-canvas-100 sm:min-h-0 sm:py-2">
        Huỷ
      </button>
      <button type="button" disabled={!canSave} onClick={() => void save(false)}
              className="min-h-[2.75rem] rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:opacity-50 sm:min-h-0 sm:py-2">
        {saving ? "Đang lưu…" : "Lưu bảng tiết"}
      </button>
    </div>
  );

  return (
    <TimetableSheet rootRef={rootRef} onClose={onClose} width="xl"
                    ariaLabel="Cài đặt tiết học" title="Cài đặt tiết học"
                    subtitle="Đặt độ dài tiết và giờ vào học từng buổi, rồi chỉnh tay nếu trường bạn có giờ lẻ."
                    footer={footer}>
      <>
        {error ? (
          <div role="alert" className="mt-1 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>
        ) : null}

        {dropWarning ? (
          <div role="alert" className="mt-1 rounded-lg border border-amber-300 bg-amber-50 px-3 py-3 text-sm text-amber-900">
            <p className="font-semibold">Bảng mới ít tiết hơn bảng cũ.</p>
            <p className="mt-1">
              {dropWarning.entries > 0
                ? `Bỏ ${dropWarning.positions.length} tiết sẽ XOÁ ${dropWarning.entries} tiết dạy đang xếp ở đó. Không khôi phục được.`
                : `Bỏ ${dropWarning.positions.length} tiết. Hiện chưa có tiết dạy nào nằm ở đó.`}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" disabled={saving} onClick={() => void save(true)}
                      className="min-h-[2.5rem] rounded-xl bg-red-600 px-4 text-sm font-semibold text-white transition hover:bg-red-700 disabled:opacity-50">
                {dropWarning.entries > 0 ? `Vẫn xoá ${dropWarning.entries} tiết dạy` : "Vẫn lưu"}
              </button>
              <button type="button" onClick={() => setDropWarning(null)}
                      className="min-h-[2.5rem] rounded-xl px-4 text-sm font-medium text-ink-600 transition hover:bg-canvas-100">
                Để tôi sửa lại
              </button>
            </div>
          </div>
        ) : null}

        <fieldset className="mt-4 rounded-xl border border-soft p-3">
          <legend className="px-1 text-xs font-semibold text-ink-700">Tạo nhanh</legend>

          <div className="grid gap-3 sm:grid-cols-2">
            <label>
              <span className={LABEL}>Số phút mỗi tiết</span>
              <input className={FIELD} type="number" inputMode="numeric" min={20} max={120}
                     value={form.lessonMinutes}
                     onChange={(event) => setForm((current) => ({ ...current, lessonMinutes: event.target.value }))} />
            </label>
            <label>
              <span className={LABEL}>Nghỉ giữa tiết (phút)</span>
              <input className={FIELD} type="number" inputMode="numeric" min={0} max={60}
                     value={form.shortBreakMinutes}
                     onChange={(event) => setForm((current) => ({ ...current, shortBreakMinutes: event.target.value }))} />
            </label>
            <label>
              <span className={LABEL}>Ra chơi dài (phút)</span>
              <input className={FIELD} type="number" inputMode="numeric" min={0} max={120}
                     value={form.longBreakMinutes}
                     onChange={(event) => setForm((current) => ({ ...current, longBreakMinutes: event.target.value }))} />
            </label>
            <label>
              <span className={LABEL}>Ra chơi sau tiết thứ</span>
              <input className={FIELD} type="number" inputMode="numeric" min={0} max={10}
                     value={form.longBreakAfterPeriod}
                     onChange={(event) => setForm((current) => ({ ...current, longBreakAfterPeriod: event.target.value }))} />
            </label>
          </div>

          <div className="mt-3 space-y-2">
            {TIMETABLE_SESSIONS.map((session) => (
              <div key={session} className="grid grid-cols-2 items-end gap-3 sm:grid-cols-3">
                <span className="col-span-2 text-sm font-semibold text-ink-900 sm:col-span-1">
                  {TIMETABLE_SESSION_LABELS[session]}
                </span>
                <label>
                  <span className={LABEL}>Số tiết</span>
                  <input className={FIELD} type="number" inputMode="numeric" min={0} max={MAX_PERIODS_PER_DAY}
                         aria-label={`Số tiết ${TIMETABLE_SESSION_LABELS[session]}`}
                         value={form.sessions[session].periods}
                         onChange={(event) => setSession(session, { periods: event.target.value })} />
                </label>
                <label>
                  <span className={LABEL}>Vào tiết 1 lúc</span>
                  <input className={FIELD} type="time"
                         aria-label={`Giờ vào ${TIMETABLE_SESSION_LABELS[session]}`}
                         value={form.sessions[session].startTime}
                         onChange={(event) => setSession(session, { startTime: event.target.value })} />
                </label>
              </div>
            ))}
          </div>

          <button type="button" onClick={regenerate}
                  className="mt-3 min-h-[2.5rem] rounded-xl border border-brand-300 bg-brand-50 px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-100">
            Tạo lại bảng tiết
          </button>
          <p className="mt-2 text-xs text-ink-500">
            Ghi đè bảng bên dưới. Chưa bấm Lưu thì chưa có gì thay đổi.
          </p>
        </fieldset>

        <div className="mt-4">
          <h3 className="text-sm font-semibold text-ink-900">Bảng tiết</h3>
          {invalid ? (
            <p role="alert" className="mt-1 text-xs font-semibold text-red-600">
              Giờ kết thúc phải sau giờ bắt đầu ({invalid.label}).
            </p>
          ) : null}

          <ul className="mt-2 space-y-2" data-testid="period-table">
            {normalized.map((draft, index) => {
              const first = index === 0 || normalized[index - 1]?.session !== draft.session;
              return (
                <li key={`${draft.session}-${draft.position}`}>
                  {first ? (
                    <p className="mb-1 mt-3 text-xs font-bold uppercase tracking-wide text-ink-500 first:mt-0">
                      {TIMETABLE_SESSION_LABELS[draft.session]}
                    </p>
                  ) : null}
                  <div className="grid grid-cols-[1fr_auto_auto_auto] items-center gap-2" data-testid={`period-row-${draft.position}`}>
                    <input className={FIELD} value={draft.label} aria-label={`Tên tiết thứ ${draft.position}`}
                           onChange={(event) => patchDraft(index, { label: event.target.value })} />
                    <input className={FIELD} type="time" value={draft.startTime} aria-label={`Giờ bắt đầu tiết thứ ${draft.position}`}
                           onChange={(event) => patchDraft(index, { startTime: event.target.value })} />
                    <input className={FIELD} type="time" value={draft.endTime} aria-label={`Giờ kết thúc tiết thứ ${draft.position}`}
                           onChange={(event) => patchDraft(index, { endTime: event.target.value })} />
                    <button type="button" aria-label={`Xoá tiết thứ ${draft.position}`}
                            onClick={() => removeDraft(index)}
                            className="flex h-9 w-9 items-center justify-center rounded-lg text-ink-500 transition hover:bg-red-50 hover:text-red-600">
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>

          {normalized.length === 0 ? (
            <p className="mt-2 text-sm text-ink-500">Chưa có tiết nào. Dùng phần “Tạo nhanh” ở trên.</p>
          ) : null}
        </div>
      </>
    </TimetableSheet>
  );
}
