"use client";

import React from "react";
import { createPortal } from "react-dom";
import {
  coveredPeriods, periodRangeLabel, TIMETABLE_KIND_LABELS,
  type TimetablePeriod, type WeekCell,
} from "@soanday/domain";
import { BookOpen, Clock, FileText, Users } from "../ui/icons.js";
import { TIMETABLE_KIND_STYLES } from "./kind-styles.js";

/** Bề ngang cố định của thẻ, để tính trước được thẻ có lọt bên phải ô hay không. */
const CARD_WIDTH = 272;
const GAP = 8;
/**
 * Chờ một nhịp trước khi hiện: lướt chuột ngang qua cả tuần mà thẻ nào cũng
 * bật lên rồi tắt thì rối mắt hơn là giúp.
 */
const OPEN_DELAY_MS = 150;

interface Anchor { top: number; left: number; right: number; bottom: number }

/**
 * Rê chuột lên một tiết là thấy đủ thông tin, không phải bấm mở hộp thoại.
 *
 * Ô tiết trong lưới chỉ rộng ~100px nên tên dài bị cắt ("Hoạt động tr…").
 * Thẻ này vẽ qua PORTAL vào `document.body` — BẮT BUỘC, không phải cho gọn:
 * ô lưới có `overflow-hidden`, thẻ bọc bảng có `overflow-x-auto`, và
 * `.page-transition` để lại `transform` khiến mọi `position: fixed` bên trong
 * bám theo nó thay vì theo màn hình. Vẽ tại chỗ thì thẻ bị cắt cụt hoặc lệch.
 *
 * Chỉ mở với chuột (`pointerType === "mouse"`): trên màn cảm ứng một cú chạm
 * vừa bắn pointerenter vừa bấm mở hộp thoại, và thẻ sẽ nháy lên đè lên hộp thoại.
 */
export function useEntryHoverCard(cell: WeekCell, periods: TimetablePeriod[] | undefined) {
  const [anchor, setAnchor] = React.useState<Anchor | null>(null);
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancel = React.useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }, []);

  const hide = React.useCallback(() => { cancel(); setAnchor(null); }, [cancel]);

  React.useEffect(() => cancel, [cancel]);

  const triggerProps = {
    onPointerEnter: (event: React.PointerEvent<HTMLElement>) => {
      if (event.pointerType !== "mouse") return;
      const target = event.currentTarget;
      cancel();
      timer.current = setTimeout(() => {
        const rect = target.getBoundingClientRect();
        setAnchor({ top: rect.top, left: rect.left, right: rect.right, bottom: rect.bottom });
      }, OPEN_DELAY_MS);
    },
    onPointerLeave: hide,
    // Bấm là mở hộp thoại sửa; kéo là dời tiết — cả hai đều không cần thẻ nữa.
    onPointerDown: hide,
  };

  const card = anchor ? <EntryHoverCard cell={cell} periods={periods} anchor={anchor} /> : null;
  return { triggerProps, card };
}

function EntryHoverCard({ cell, periods, anchor }: { cell: WeekCell; periods: TimetablePeriod[] | undefined; anchor: Anchor }) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [position, setPosition] = React.useState<{ top: number; left: number } | null>(null);

  // Đo thẻ THẬT sau khi dựng rồi mới đặt chỗ: ghi chú dài làm thẻ cao bao nhiêu
  // thì không đoán trước được, và thẻ ở tiết cuối buổi chiều không được tràn
  // khỏi mép dưới màn hình.
  React.useLayoutEffect(() => {
    const height = ref.current?.offsetHeight ?? 0;
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const fitsRight = anchor.right + GAP + CARD_WIDTH <= viewportWidth - GAP;
    const left = fitsRight
      ? anchor.right + GAP
      : Math.max(GAP, anchor.left - GAP - CARD_WIDTH);
    const top = Math.max(GAP, Math.min(anchor.top, viewportHeight - height - GAP));
    setPosition({ top, left });
  }, [anchor]);

  const style = TIMETABLE_KIND_STYLES[cell.kind];
  const covered = periods ? coveredPeriods(periods, cell.periodId, cell.periodSpan) : [];
  const first = covered[0];
  const last = covered[covered.length - 1];
  const timeLabel = first && last ? `${periodRangeLabel(covered)} · ${first.startTime}–${last.endTime}` : null;
  const showSubject = cell.subjectLabel && cell.subjectLabel.trim() !== cell.title.trim();

  const content = (
    <div
      ref={ref}
      role="tooltip"
      data-testid="entry-hover-card"
      style={{
        position: "fixed", width: CARD_WIDTH, zIndex: 60,
        top: position?.top ?? anchor.top, left: position?.left ?? anchor.right + GAP,
        // Ẩn ở lượt dựng đầu (chưa đo) để thẻ không nháy ở sai chỗ rồi mới nhảy về.
        visibility: position ? "visible" : "hidden",
      }}
      className="pointer-events-none rounded-xl border border-soft bg-white p-3 text-left shadow-lg"
    >
      <p className="flex items-center gap-1.5 text-[0.6875rem] font-semibold uppercase tracking-wide text-ink-500">
        <span className={`h-2 w-2 rounded-full ${style.dotClass}`} aria-hidden="true" />
        {TIMETABLE_KIND_LABELS[cell.kind]}
        {cell.overrideAction === "moved" ? <span className="normal-case">· đã dời buổi này</span> : null}
        {cell.overrideAction === "modified" ? <span className="normal-case">· đã sửa buổi này</span> : null}
      </p>
      <p className={`mt-1 break-words text-sm font-semibold ${style.titleClass}`}>{cell.title}</p>
      <dl className="mt-2 space-y-1 text-xs text-ink-700">
        {timeLabel ? (
          <div className="flex items-start gap-1.5">
            <dt className="shrink-0"><Clock className="h-3.5 w-3.5 text-ink-500" aria-label="Thời gian" /></dt>
            <dd>{timeLabel}</dd>
          </div>
        ) : null}
        {showSubject ? (
          <div className="flex items-start gap-1.5">
            <dt className="shrink-0"><BookOpen className="h-3.5 w-3.5 text-ink-500" aria-label="Môn" /></dt>
            <dd className="break-words">{cell.subjectLabel}</dd>
          </div>
        ) : null}
        {cell.classLabel ? (
          <div className="flex items-start gap-1.5">
            <dt className="shrink-0"><Users className="h-3.5 w-3.5 text-ink-500" aria-label="Lớp" /></dt>
            <dd className="break-words">Lớp {cell.classLabel}</dd>
          </div>
        ) : null}
        {cell.room ? (
          <div className="flex items-start gap-1.5">
            <dt className="w-3.5 shrink-0 text-center text-[0.625rem] font-bold leading-4 text-ink-500">P.</dt>
            <dd className="break-words">Phòng {cell.room}</dd>
          </div>
        ) : null}
        {cell.note ? (
          <div className="flex items-start gap-1.5">
            <dt className="shrink-0"><FileText className="h-3.5 w-3.5 text-ink-500" aria-label="Ghi chú" /></dt>
            <dd className="line-clamp-6 whitespace-pre-line break-words">{cell.note}</dd>
          </div>
        ) : null}
      </dl>
      <p className="mt-2 border-t border-soft pt-1.5 text-[0.6875rem] text-ink-500">Bấm vào tiết để sửa</p>
    </div>
  );

  return typeof document === "undefined" ? content : createPortal(content, document.body);
}
