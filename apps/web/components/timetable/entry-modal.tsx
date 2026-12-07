"use client";

import React from "react";
import {
  coveredPeriods, periodRangeLabel, periodSpanClashes, sessionContextOf,
  TIMETABLE_KIND_LABELS, TIMETABLE_KIND_ORDER, TIMETABLE_SESSION_LABELS,
  type TimetableKind, type TimetablePeriod, type WeekCell,
} from "@soanday/domain";
import { Trash2 } from "../ui/icons.js";
import { TIMETABLE_KIND_STYLES } from "./kind-styles.js";
import { TimetableSheet } from "./sheet-shell.js";

export interface EntryDraft {
  kind: TimetableKind;
  title: string;
  classLabel: string;
  subjectLabel: string;
  room: string;
  note: string;
  /** Số tiết liền nhau, tính từ tiết đang chọn. */
  periodSpan: number;
  /** New entries only: recurs weekly for the whole term, or just this one date. Ignored when editing an existing entry. */
  recurs: boolean;
}

// `text-base` trên điện thoại: iOS Safari TỰ PHÓNG TO trang khi focus vào ô có
// cỡ chữ dưới 16px, và sau đó không thu lại — nên ô nhập nhỏ hơn 16px làm màn
// hình nhảy mỗi lần gõ. `min-h-[2.75rem]` là 44px, cỡ vùng chạm tối thiểu.
const FIELD = "min-h-[2.75rem] w-full rounded-xl border border-soft bg-white px-3 py-2 text-base text-ink-900 outline-none focus:ring-2 focus:ring-brand-500 sm:min-h-0 sm:rounded-lg sm:text-sm";
const LABEL = "mb-1 block text-xs font-semibold text-ink-700";
const TOGGLE_ACTIVE = "border-brand-300 bg-brand-50 text-brand-900";
const TOGGLE_INACTIVE = "border-soft bg-white text-ink-500 hover:bg-canvas-100";

export function EntryModal({
  cell, slotLabel, periods, startPeriodId, dayCells = [], classOptions, subjectOptions, saving, error, inert, onSave, onDelete, onClose,
}: {
  /** null when adding into an empty slot. */
  cell: WeekCell | null;
  slotLabel: string;
  /** Bộ tiết của giáo viên — để biết từ tiết bắt đầu còn bao nhiêu tiết trong buổi. */
  periods: TimetablePeriod[];
  /** Tiết bắt đầu của khối đang thêm/sửa. */
  startPeriodId: string;
  /** Các tiết khác trên CÙNG NGÀY, để cảnh báo trước khi khối đè lên chúng. */
  dayCells?: WeekCell[];
  classOptions: string[];
  subjectOptions: string[];
  saving: boolean;
  /** Inline text for a write that failed. The modal stays mounted (see timetable-screen.tsx) so the typed draft below survives the failure. */
  error?: string | null;
  /** True while ScopeDialog is stacked on top of this modal — keeps the draft's state alive without taking focus, Escape, or interaction away from the dialog above it. */
  inert?: boolean;
  onSave: (draft: EntryDraft) => void;
  onDelete: (() => void) | null;
  onClose: () => void;
}) {
  const [draft, setDraft] = React.useState<EntryDraft>({
    kind: cell?.kind ?? "lesson",
    title: cell?.title ?? "",
    classLabel: cell?.classLabel ?? "",
    subjectLabel: cell?.subjectLabel ?? "",
    room: cell?.room ?? "",
    note: cell?.note ?? "",
    periodSpan: cell?.periodSpan ?? 1,
    recurs: true,
  });

  const rootRef = React.useRef<HTMLDivElement>(null);

  // `inert` isn't in this React/TS version's HTMLAttributes, so it's set
  // imperatively via the DOM rather than as a JSX prop.
  React.useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    if (inert) el.setAttribute("inert", ""); else el.removeAttribute("inert");
  }, [inert]);

  React.useEffect(() => {
    if (inert) return;
    rootRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [inert, onClose]);

  const set = <K extends keyof EntryDraft>(key: K, value: EntryDraft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));

  // Với tiết dạy, tên tiết mặc định chính là tên môn — giáo viên gõ một chỗ.
  const title = draft.title.trim() || (draft.kind === "lesson" ? draft.subjectLabel.trim() : "");
  const canSave = title.length > 0 && !saving;

  // Số lựa chọn lấy THẲNG từ bộ tiết giáo viên đã cài: buổi sáng 5 tiết, bắt
  // đầu từ tiết 3 thì còn tiết 3, 4, 5 — đúng 3 lựa chọn. Khối không vắt qua
  // giờ nghỉ giữa hai buổi. Không có trần cứng: buổi 6–7 tiết thì hiện đủ.
  const session = sessionContextOf(periods, startPeriodId);
  const remaining = session?.remaining ?? [];
  const sessionPeriods = session?.sessionPeriods ?? [];
  const startPeriod = remaining[0];
  const sessionLabel = startPeriod ? TIMETABLE_SESSION_LABELS[startPeriod.session] : "";
  const covered = coveredPeriods(periods, startPeriodId, draft.periodSpan);
  const firstCovered = covered[0];
  const lastCovered = covered[covered.length - 1];
  // Chính tiết đang sửa không phải là "tiết khác" để cảnh báo.
  const otherCells = dayCells.filter((other) => !(cell && other.entryId === cell.entryId && other.occursOn === cell.occursOn));
  const clashesFor = (span: number) => periodSpanClashes(periods, startPeriodId, span, otherCells);
  const clashes = clashesFor(draft.periodSpan);

  const footer = (
    // `flex-col-reverse` trên điện thoại: nút chính (Lưu) nằm trên cùng, ngay
    // tầm ngón cái — đúng thứ tự các app native vẫn xếp.
    <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
      {onDelete ? (
        <button type="button" onClick={onDelete} disabled={saving}
                className="inline-flex min-h-[2.75rem] w-full items-center justify-center gap-1.5 rounded-xl px-3 text-sm font-semibold text-red-600 transition hover:bg-red-50 disabled:opacity-50 sm:min-h-0 sm:w-auto sm:py-2">
          <Trash2 className="h-4 w-4" aria-hidden="true" /> Xoá
        </button>
      ) : <span className="hidden sm:block" />}
      <div className="flex flex-col-reverse gap-2 sm:flex-row">
        <button type="button" onClick={onClose}
                className="min-h-[2.75rem] rounded-xl px-4 text-sm font-medium text-ink-500 transition hover:bg-canvas-100 sm:min-h-0 sm:py-2">
          Huỷ
        </button>
        <button type="button" disabled={!canSave} onClick={() => onSave({ ...draft, title })}
                className="min-h-[2.75rem] rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:opacity-50 sm:min-h-0 sm:py-2">
          {saving ? "Đang lưu…" : "Lưu"}
        </button>
      </div>
    </div>
  );

  return (
    <TimetableSheet rootRef={rootRef} inert={inert} onClose={onClose}
                    ariaLabel={cell ? "Sửa tiết" : "Thêm tiết"}
                    title={cell ? "Sửa tiết" : "Thêm tiết"} subtitle={slotLabel} footer={footer}>
      <>
        {error ? (
          <div role="alert" className="mt-1 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>
        ) : null}

        {cell === null ? (
          <fieldset className="mt-4">
            <legend className={LABEL}>Lặp lại</legend>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => set("recurs", true)} aria-pressed={draft.recurs}
                      className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition ${draft.recurs ? TOGGLE_ACTIVE : TOGGLE_INACTIVE}`}>
                Lặp lại hằng tuần
              </button>
              <button type="button" onClick={() => set("recurs", false)} aria-pressed={!draft.recurs}
                      className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition ${!draft.recurs ? TOGGLE_ACTIVE : TOGGLE_INACTIVE}`}>
                Chỉ ngày này
              </button>
            </div>
          </fieldset>
        ) : null}

        <fieldset className="mt-4">
          <legend className={LABEL}>Loại tiết</legend>
          <div className="flex flex-wrap gap-2">
            {TIMETABLE_KIND_ORDER.map((kind) => {
              const style = TIMETABLE_KIND_STYLES[kind];
              const active = draft.kind === kind;
              return (
                <button
                  key={kind}
                  type="button"
                  onClick={() => set("kind", kind)}
                  aria-pressed={active}
                  className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                    active ? `${style.cellClass} ${style.titleClass}` : "border-soft bg-white text-ink-500 hover:bg-canvas-100"
                  }`}
                >
                  {TIMETABLE_KIND_LABELS[kind]}
                </button>
              );
            })}
          </div>
        </fieldset>

        {startPeriod ? (
          <fieldset className="mt-4">
            {/* <legend> phải là con đầu tiên của <fieldset>, nên dòng giải thích
                nằm TRONG legend chứ không bọc legend bằng một <div>. */}
            <legend className="mb-1 flex w-full flex-wrap items-baseline justify-between gap-x-2">
              <span className="text-xs font-semibold text-ink-700">Số tiết</span>
              {/* Nói ra luật đang áp dụng, lấy từ chính cài đặt tiết học của giáo
                  viên — không có dòng này thì "chỉ có 3 lựa chọn" trông như một
                  giới hạn cứng vô cớ. */}
              <span data-testid="entry-span-context" className="text-[0.6875rem] font-normal text-ink-500">
                {sessionLabel} có {sessionPeriods.length} tiết
                {remaining.length < sessionPeriods.length ? ` · từ ${startPeriod.label} còn ${remaining.length} tiết` : ""}
              </span>
            </legend>
            {remaining.length > 1 ? (
              <div className="flex flex-wrap gap-2">
                {remaining.map((_, index) => {
                  const count = index + 1;
                  const active = draft.periodSpan === count;
                  const clashing = clashesFor(count).length > 0;
                  return (
                    <button key={count} type="button" onClick={() => set("periodSpan", count)}
                            aria-pressed={active}
                            aria-label={`${count} tiết`}
                            className={`flex min-w-[4.5rem] flex-col items-start rounded-xl border px-3 py-1.5 text-left transition ${active ? TOGGLE_ACTIVE : TOGGLE_INACTIVE}`}>
                      <span className="flex items-center gap-1 text-xs font-semibold">
                        {count} tiết
                        {clashing ? <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden="true" /> : null}
                      </span>
                      <span className="text-[0.6875rem] font-normal text-ink-500">
                        {periodRangeLabel(remaining.slice(0, count))}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <p data-testid="entry-span-last" className="text-xs text-ink-500">
                {startPeriod.label} là tiết cuối {sessionLabel.toLowerCase()} nên tiết này chỉ dài 1 tiết.
              </p>
            )}
            {firstCovered && lastCovered && draft.periodSpan > 1 ? (
              <p data-testid="entry-span-hint" className="mt-1.5 text-xs text-ink-700">
                {periodRangeLabel(covered)} · {firstCovered.startTime}–{lastCovered.endTime}
              </p>
            ) : null}
            {clashes.length > 0 ? (
              <p role="status" data-testid="entry-span-clash"
                 className="mt-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900">
                {clashes.map(({ period, cell: other }) =>
                  `${period.label} đang có ${other.title}${other.classLabel ? ` (${other.classLabel})` : ""}`).join("; ")}
                . Vẫn lưu được — hai tiết sẽ xếp chung một ô.
              </p>
            ) : null}
          </fieldset>
        ) : null}

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className="sm:col-span-2">
            <span className={LABEL}>Tên tiết</span>
            <input className={FIELD} value={draft.title} placeholder={draft.kind === "lesson" ? "Để trống sẽ lấy theo tên môn" : "Ví dụ: Họp chuyên môn"}
                   onChange={(event) => set("title", event.target.value)} />
          </label>

          <label>
            <span className={LABEL}>Môn</span>
            <input className={FIELD} list="timetable-subjects" value={draft.subjectLabel}
                   onChange={(event) => set("subjectLabel", event.target.value)} />
            <datalist id="timetable-subjects">
              {subjectOptions.map((value) => <option key={value} value={value} />)}
            </datalist>
          </label>

          <label>
            <span className={LABEL}>Lớp</span>
            <input className={FIELD} list="timetable-classes" value={draft.classLabel} placeholder="Ví dụ: 6A1"
                   onChange={(event) => set("classLabel", event.target.value)} />
            <datalist id="timetable-classes">
              {classOptions.map((value) => <option key={value} value={value} />)}
            </datalist>
          </label>

          <label>
            <span className={LABEL}>Phòng</span>
            <input className={FIELD} value={draft.room} placeholder="Ví dụ: 101"
                   onChange={(event) => set("room", event.target.value)} />
          </label>

          <label className="sm:col-span-2">
            <span className={LABEL}>Ghi chú</span>
            <textarea className={`${FIELD} min-h-[4.5rem]`} value={draft.note}
                      onChange={(event) => set("note", event.target.value)} />
          </label>
        </div>

      </>
    </TimetableSheet>
  );
}
