"use client";

import React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  addIsoDays, addIsoMonths, dayOfWeekOf, isoWeekStart, TIMETABLE_DAY_LABELS, weekEndOf,
  type MonthGrid as MonthGridData, type TimetableEditScope, type TimetablePeriod, type TimetableTerm,
  type WeekCell, type WeekGrid as WeekGridData,
} from "@soanday/domain";
import { TimetableBanner } from "./banner.js";
import { TimetableFilterBar, type FilterBarNav, type TimetableViewMode } from "./filter-bar.js";
import { WeekGrid } from "./week-grid.js";
import { DayGrid } from "./day-grid.js";
import { MonthGrid } from "./month-grid.js";
import { EntryModal, type EntryDraft } from "./entry-modal.js";
import { ScopeDialog } from "./scope-dialog.js";
import { TodayPanel } from "./today-panel.js";
import { WeekSummaryCard } from "./week-summary-card.js";
import { QuickActionsCard } from "./quick-actions-card.js";
import { SyncCard } from "./sync-card.js";
import { CalendarSyncDialog, type TimetableFeedToken } from "./calendar-sync-dialog.js";
import { ZaloDialog } from "./zalo-dialog.js";
import { ImportDialog } from "./import-dialog.js";
import { PeriodSettingsDialog } from "./period-settings-dialog.js";

export interface TimetableView {
  terms: TimetableTerm[];
  term: TimetableTerm;
  periods: TimetablePeriod[];
  grid: WeekGridData;
  classOptions: string[];
  subjectOptions: string[];
  today: string;
  /** Seeds SyncCard's "Đã kết nối" pill correctly on first paint — see queries.ts's TimetableWeekView. */
  hasFeedToken: boolean;
  /** Cùng lý do với `hasFeedToken`: gieo từ máy chủ để nhãn Zalo đúng ngay lần vẽ đầu. */
  hasZaloLink: boolean;
  /**
   * `YYYY-MM` the server resolved for the month grid — always present (falls
   * back to today's month) even while the week grid is showing, so the first
   * "Xem lịch tháng" click has a sensible target already computed.
   */
  month: string;
  /** Only populated when the page rendered with `?view=thang` — see queries.ts's loadTimetableMonthGrid. */
  monthGrid?: MonthGridData;
}

/** "2026-09-01" → "01/09". */
function dayLabel(date: string): string {
  return `${date.slice(8, 10)}/${date.slice(5, 7)}`;
}

/** e.g. "Tiết 1 · Thứ Hai, 01/09". */
function slotLabel(period: TimetablePeriod | undefined, date: string): string {
  const dayName = TIMETABLE_DAY_LABELS[dayOfWeekOf(date) - 2] ?? "";
  return `${period?.label ?? ""} · ${dayName}, ${dayLabel(date)}`;
}

/**
 * Các tiết hiển thị trên một ngày, lấy từ lưới đang có trong trình duyệt:
 * lưới tuần khi xem tuần/ngày, lưới tháng khi đang sửa từ chế độ tháng (ngày
 * đó có thể không thuộc tuần đã tải).
 */
function cellsOn(view: TimetableView, date: string): WeekCell[] {
  if (view.grid.days.includes(date)) return view.grid.cells.filter((cell) => cell.renderedOn === date);
  for (const week of view.monthGrid?.weeks ?? []) {
    const day = week.days.find((candidate) => candidate.date === date);
    if (day) return day.cells;
  }
  return [];
}

type PendingWrite =
  | { intent: "edit"; cell: WeekCell; draft: EntryDraft }
  | { intent: "delete"; cell: WeekCell }
  | { intent: "move"; cell: WeekCell; periodId: string; date: string };

/**
 * `initial` IS the view — this component renders it directly rather than
 * copying it into local state. The server component that renders this page
 * re-runs on every `router.replace`/`router.refresh` and hands down a fresh
 * `initial`, so a local `useState(initial)` copy would (a) never re-sync with
 * later props, silently showing a stale grid, and (b) require a second,
 * unsequenced client-side fetch to `/api/timetable` that races the server
 * render and can overwrite a newer result with a slower older one. Keeping
 * the server component as the single source of truth avoids both at once.
 */
export function TimetableScreen({ initial }: { initial: TimetableView }) {
  const router = useRouter();
  const params = useSearchParams();
  const [isPending, startTransition] = React.useTransition();

  const classLabel = params.get("class") ?? "";
  const subjectLabel = params.get("subject") ?? "";
  const viewParam = params.get("view");
  const urlViewMode: TimetableViewMode = viewParam === "thang" ? "thang" : viewParam === "ngay" ? "ngay" : "tuan";
  const search = params.toString();

  /**
   * `view` và `day` là hai tham số THUẦN HIỂN THỊ: đổi chúng không cần thêm một
   * byte dữ liệu nào từ máy chủ. Lịch ngày là tập con của lưới tuần đã tải, và
   * lưới tháng nay luôn được tải kèm (xem `page.tsx`).
   *
   * Trước đây chúng đi qua `router.replace`, mà trang là `force-dynamic` nên
   * MỖI LẦN bấm Ngày/Tuần/Tháng chạy lại cả server component: một lượt gọi xác
   * thực + `ensureTimetableBootstrap` (học kỳ, tiết) + entries + overrides +
   * danh sách lớp + danh sách môn ≈ sáu lượt truy vấn — chỉ để nhận về đúng dữ
   * liệu trình duyệt đang cầm. Đó là độ trễ người dùng cảm thấy, và không hoạt
   * ảnh nào che được.
   *
   * Nay chúng nằm ở state và chỉ ghi vào URL bằng `history.replaceState` (giữ
   * được chia sẻ link và tải lại), không đụng router. `useSearchParams` không
   * thấy các thay đổi đó, nên `search` chỉ đổi khi có điều hướng THẬT — và đúng
   * lúc ấy URL trở lại làm nguồn sự thật, xoá lớp đè.
   */
  const [shallow, setShallow] = React.useState<{ view: TimetableViewMode; day: string | null } | null>(null);
  React.useEffect(() => { setShallow(null); }, [search]);

  const viewMode: TimetableViewMode = shallow?.view ?? urlViewMode;

  /** Ghi `view`/`day` vào URL mà không gọi router — không có vòng đi-về nào. */
  const writeUrl = React.useCallback((next: Record<string, string>) => {
    if (typeof window === "undefined") return;
    const query = new URLSearchParams(window.location.search);
    for (const [key, value] of Object.entries(next)) {
      if (value) query.set(key, value); else query.delete(key);
    }
    const qs = query.toString();
    window.history.replaceState(null, "", qs ? `/thoi-khoa-bieu?${qs}` : "/thoi-khoa-bieu");
  }, []);

  const navigate = React.useCallback((next: Record<string, string>) => {
    const query = new URLSearchParams(search);
    // Gộp lại lớp đè nông trước đã: `useSearchParams` không thấy những gì
    // `writeUrl` ghi, nên nếu bỏ qua thì lần điều hướng thật kế tiếp sẽ nuốt
    // mất chế độ xem và ngày người dùng vừa chọn.
    if (shallow) {
      if (shallow.view === "tuan") query.delete("view"); else query.set("view", shallow.view);
      if (shallow.day) query.set("day", shallow.day); else query.delete("day");
    }
    for (const [key, value] of Object.entries(next)) {
      if (value) query.set(key, value); else query.delete(key);
    }
    // Bọc trong transition, KHÔNG phải để cho đẹp: đổi Ngày/Tuần/Tháng là một
    // vòng đi-về máy chủ (server component render lại rồi query Supabase). Thiếu
    // nó thì `isPending` luôn false, màn hình đứng im vài trăm mili-giây rồi lưới
    // mới nhảy vào — đúng cái "giật" nhìn thấy. Có rồi thì lưới cũ ở nguyên chỗ
    // và mờ đi trong lúc chờ (xem `[data-pending]` trong globals.css), không bao
    // giờ để trống màn hình.
    startTransition(() => {
      router.replace(`/thoi-khoa-bieu?${query.toString()}`, { scroll: false });
    });
  }, [router, search, shallow]);

  // Task 9 calls this after a mutation. There is no client-side data to
  // refetch — the server component is the source of truth — so "refresh"
  // just asks Next to re-run it and hand down a new `initial`.
  const refresh = React.useCallback(() => {
    startTransition(() => { router.refresh(); });
  }, [router]);

  const weekStart = initial.grid.weekStart;

  // F3: the spec bounds week paging to the current term's own range so a
  // teacher cannot page into a term that does not exist. `weekStart` is
  // always a Monday already, so the first/last week straddling the term's
  // boundary dates is just their own Monday.
  const firstWeekOfTerm = isoWeekStart(initial.term.startDate);
  const lastWeekOfTerm = isoWeekStart(initial.term.endDate);
  const canGoPrevWeek = weekStart > firstWeekOfTerm;
  const canGoNextWeek = weekStart < lastWeekOfTerm;

  // Same bound, one level coarser: a month's own YYYY-MM string compares
  // lexicographically just like a date string does.
  const month = initial.month;
  const firstMonthOfTerm = initial.term.startDate.slice(0, 7);
  const lastMonthOfTerm = initial.term.endDate.slice(0, 7);
  const canGoPrevMonth = month > firstMonthOfTerm;
  const canGoNextMonth = month < lastMonthOfTerm;

  // Chế độ ngày là *thuần client*: lưới tuần máy chủ trả về đã chứa đủ bảy
  // ngày, nên xem một ngày chỉ là lọc `grid.cells` — không route, không truy
  // vấn nào thêm. Cái giá là `week` trên URL luôn phải là thứ Hai của `day`
  // (máy chủ dựa vào `week` để biết nạp lưới nào), nên mọi lần điều hướng
  // ngày đều đặt cả hai cùng lúc — xem `goToDay`.
  const defaultDay = initial.grid.days.includes(initial.today)
    ? initial.today
    : (initial.grid.days[0] ?? initial.today);
  const dayParam = shallow ? shallow.day : params.get("day");
  const day = dayParam ?? defaultDay;
  // Cùng giới hạn học kỳ như tuần/tháng (F3), chỉ khác đơn vị.
  const canGoPrevDay = day > initial.term.startDate;
  const canGoNextDay = day < initial.term.endDate;

  const goToDay = React.useCallback((date: string) => {
    const targetWeek = isoWeekStart(date);
    // Cùng tuần ⇒ lưới bảy ngày đã nằm sẵn trong trình duyệt: đổi hiển thị
    // ngay lập tức, chỉ ghi URL cho chia sẻ/tải lại. Khác tuần thì máy chủ
    // thật sự phải nạp lưới mới, lúc đó mới đi qua router.
    if (targetWeek === initial.grid.weekStart) {
      setShallow({ view: "ngay", day: date });
      writeUrl({ view: "ngay", day: date });
      return;
    }
    navigate({ view: "ngay", day: date, week: targetWeek });
  }, [initial.grid.weekStart, navigate, writeUrl]);

  // Always targets the currently-displayed WEEK (not the month grid, even
  // while viewMode === "thang") — the PDF export is a weekly document, and
  // `weekStart` stays a well-defined "current week" regardless of which
  // grid the screen is showing. Carries the same term/class/subject filters
  // the grid itself is reading, so the download matches what's on screen.
  const pdfHref = React.useMemo(() => {
    const query = new URLSearchParams({ term: initial.term.id, week: weekStart });
    if (classLabel) query.set("class", classLabel);
    if (subjectLabel) query.set("subject", subjectLabel);
    return `/api/timetable/pdf?${query.toString()}`;
  }, [initial.term.id, weekStart, classLabel, subjectLabel]);

  const nav: FilterBarNav = viewMode === "ngay"
    ? {
        mode: "ngay", day, canGoPrevDay, canGoNextDay,
        onPrevDay: () => { if (canGoPrevDay) goToDay(addIsoDays(day, -1)); },
        onNextDay: () => { if (canGoNextDay) goToDay(addIsoDays(day, 1)); },
      }
    : viewMode === "tuan"
    ? {
        mode: "tuan", weekNumber: initial.grid.weekNumber, weekStart, weekEnd: weekEndOf(weekStart),
        canGoPrevWeek, canGoNextWeek,
        onPrevWeek: () => { if (canGoPrevWeek) navigate({ week: addIsoDays(weekStart, -7) }); },
        onNextWeek: () => { if (canGoNextWeek) navigate({ week: addIsoDays(weekStart, 7) }); },
      }
    : {
        mode: "thang", month, canGoPrevMonth, canGoNextMonth,
        onPrevMonth: () => { if (canGoPrevMonth) navigate({ view: "thang", month: addIsoMonths(month, -1) }); },
        onNextMonth: () => { if (canGoNextMonth) navigate({ view: "thang", month: addIsoMonths(month, 1) }); },
      };

  const [editing, setEditing] = React.useState<{ cell: WeekCell | null; periodId: string; date: string } | null>(null);
  const [pendingWrite, setPendingWrite] = React.useState<PendingWrite | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // `feedToken` (the object, with the URL) is undefined until the dialog
  // fetches or creates it — calendar-sync-dialog.tsx fetches only when
  // opened, never eagerly. `hasFeedToken` (just the boolean) is separate and
  // seeded from the server so SyncCard's "Đã kết nối" pill is right on first
  // paint, before the dialog has ever been opened.
  const [feedToken, setFeedToken] = React.useState<TimetableFeedToken | null | undefined>(undefined);
  const [hasFeedToken, setHasFeedToken] = React.useState(initial.hasFeedToken);
  const [syncDialogOpen, setSyncDialogOpen] = React.useState(false);

  // Gieo từ máy chủ để nhãn đúng ngay lần vẽ đầu; `ZaloDialog` báo ngược lên
  // qua `onLinkedChange` khi giáo viên kết nối hoặc ngắt kết nối, nên nhãn đổi
  // ngay mà không phải tải lại trang.
  const [zaloLinked, setZaloLinked] = React.useState(initial.hasZaloLink);
  const [zaloDialogOpen, setZaloDialogOpen] = React.useState(false);
  const [importDialogOpen, setImportDialogOpen] = React.useState(false);
  const [periodSettingsOpen, setPeriodSettingsOpen] = React.useState(false);

  const handleFeedTokenChange = React.useCallback((token: TimetableFeedToken | null) => {
    setFeedToken(token);
    setHasFeedToken(token !== null);
  }, []);

  const send = React.useCallback(async (input: RequestInfo, init: RequestInit) => {
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(input, init);
      if (!response.ok) {
        // Giữ nguyên modal/hộp thoại phạm vi và dữ liệu đã nhập để giáo viên
        // thử lại; chỉ đóng khi máy chủ xác nhận đã ghi thành công.
        setError("Không lưu được thay đổi. Vui lòng thử lại.");
        return;
      }
      setEditing(null);
      setPendingWrite(null);
      refresh();
    } finally {
      setSaving(false);
    }
  }, [refresh]);

  const applyWrite = React.useCallback(async (write: PendingWrite, scope: TimetableEditScope) => {
    const query = `scope=${scope}&date=${write.cell.occursOn}`;
    if (write.intent === "delete") {
      await send(`/api/timetable/entries/${write.cell.entryId}?${query}`, { method: "DELETE" });
      return;
    }
    const body = write.intent === "move"
      ? { movedToDate: write.date, movedToPeriodId: write.periodId }
      : {
          kind: write.draft.kind,
          title: write.draft.title,
          subjectLabel: write.draft.subjectLabel || null,
          classLabel: write.draft.classLabel || null,
          room: write.draft.room || null,
          note: write.draft.note || null,
          // Chỉ gửi khi đổi thật: gửi lại đúng số cũ với "chỉ buổi này" sẽ ghim
          // một ngoại lệ vô nghĩa, và buổi đó thôi đi theo mẫu lặp về sau.
          ...(write.draft.periodSpan !== write.cell.periodSpan ? { periodSpan: write.draft.periodSpan } : {}),
        };
    await send(`/api/timetable/entries/${write.cell.entryId}?${query}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  }, [send]);

  /** A move is always a single-occurrence change, so it never raises the dialog. */
  const start = React.useCallback((write: PendingWrite) => {
    if (write.intent === "move") { void applyWrite(write, "one"); return; }
    if (!write.cell.recurring) { void applyWrite(write, "all"); return; }
    setPendingWrite(write);
  }, [applyWrite]);

  const createEntry = React.useCallback(async (periodId: string, date: string, draft: EntryDraft) => {
    setSaving(true);
    setError(null);
    // "Chỉ ngày này" makes a genuinely one-off entry (effectiveFrom === effectiveTo);
    // otherwise it covers the whole term, as every entry did before this toggle existed.
    const effectiveFrom = draft.recurs ? initial.term.startDate : date;
    const effectiveTo = draft.recurs ? initial.term.endDate : date;
    try {
      const response = await fetch("/api/timetable/entries", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          termId: initial.term.id,
          dayOfWeek: dayOfWeekOf(date),
          periodId,
          periodSpan: draft.periodSpan,
          kind: draft.kind,
          title: draft.title,
          subjectLabel: draft.subjectLabel || null,
          classLabel: draft.classLabel || null,
          room: draft.room || null,
          note: draft.note || null,
          effectiveFrom,
          effectiveTo,
        }),
      });
      if (!response.ok) {
        setError("Không lưu được thay đổi. Vui lòng thử lại.");
        return;
      }
      setEditing(null);
      refresh();
    } finally {
      setSaving(false);
    }
  }, [initial.term.id, initial.term.startDate, initial.term.endDate, refresh]);

  const period = editing ? initial.periods.find((candidate) => candidate.id === editing.periodId) : undefined;

  return (
    <div className="timetable-print-root space-y-4" data-pending={String(isPending)}>
      <div className="print:hidden">
        <TimetableBanner />
      </div>
      <div className="print:hidden">
        <TimetableFilterBar
          nav={nav}
          terms={initial.terms}
          termId={initial.term.id}
          classOptions={initial.classOptions}
          subjectOptions={initial.subjectOptions}
          classLabel={classLabel}
          subjectLabel={subjectLabel}
          viewMode={viewMode}
          today={initial.today}
          minDate={initial.term.startDate}
          maxDate={initial.term.endDate}
          // Lịch con trả về một ngày; đi đâu với ngày đó là tuỳ chế độ đang
          // xem — cùng ba đích mà ‹ › và nút "Hôm nay" vẫn dùng.
          onPickDate={(date) => {
            if (viewMode === "ngay") { goToDay(date); return; }
            if (viewMode === "thang") { navigate({ view: "thang", month: date.slice(0, 7) }); return; }
            // Ghi cả `day`, không chỉ `week`. Nếu ngày được chọn vốn đã nằm
            // trong tuần đang xem thì `week` không đổi và màn hình đứng im —
            // giáo viên bấm một ngày mà không thấy gì xảy ra, tưởng hỏng.
            // `day` khiến cột ngày đó được đánh dấu, nên thao tác luôn có phản hồi.
            navigate({ week: isoWeekStart(date), day: date });
          }}
          onViewModeChange={(mode) => {
            // Cả ba lưới đều đã có dữ liệu ở client, nên đổi chế độ xem là
            // thao tác tức thì — không router, không truy vấn.
            if (mode === "thang") { setShallow({ view: "thang", day: null }); writeUrl({ view: "thang", day: "" }); return; }
            if (mode === "ngay") { goToDay(day); return; }
            setShallow({ view: "tuan", day: null }); writeUrl({ view: "", day: "" });
          }}
          onToday={() => {
            if (viewMode === "thang") { navigate({ view: "thang", month: initial.today.slice(0, 7) }); return; }
            if (viewMode === "ngay") { goToDay(initial.today); return; }
            navigate({ week: isoWeekStart(initial.today) });
          }}
          onTermChange={(value) => {
            // Clearing `week` used to fall back to the week containing
            // "hôm nay", which can sit outside the term just chosen and
            // renders an empty grid with no explanation. Snap to the new
            // term's own first week (and, symmetrically, first month) instead.
            const nextTerm = initial.terms.find((candidate) => candidate.id === value);
            navigate({
              term: value,
              week: nextTerm ? isoWeekStart(nextTerm.startDate) : "",
              month: nextTerm ? nextTerm.startDate.slice(0, 7) : "",
            });
          }}
          onClassChange={(value) => navigate({ class: value })}
          onSubjectChange={(value) => navigate({ subject: value })}
        />
      </div>
      <div className="print:hidden">
        <QuickActionsCard
          onPrint={() => window.print()}
          onOpenCalendarSync={() => setSyncDialogOpen(true)}
          // Cùng đích với nút "Tháng" ở bộ chọn, nên cũng dọn `day` để URL
          // không giữ lại một ngày mà lưới tháng không dùng đến.
          onOpenMonthView={() => navigate({ view: "thang", day: "" })}
          onOpenImport={() => setImportDialogOpen(true)}
          onOpenPeriodSettings={() => setPeriodSettingsOpen(true)}
          pdfHref={pdfHref}
        />
      </div>
      {/* Rail chỉ nằm cạnh lưới từ 1440px trở lên, không phải từ `xl` (1280px).
          Lưới có min-width 50rem (800px); ở 1280px một rail cạnh bên chỉ chừa
          lại 671px nên cột Chủ Nhật bị cắt cụt — thời khoá biểu giấu mất một
          ngày. Dưới 1440px rail xuống dưới lưới, lưới lấy trọn bề ngang và
          không ngày nào bị mất. Rail 18rem (không phải 20rem) để ở đúng
          1440px vẫn còn đủ chỗ cho cả bảy ngày. */}
      <div className="grid gap-4 min-[1440px]:grid-cols-[minmax(0,1fr)_18rem]">
        <div id="luoi-thoi-khoa-bieu" className="min-w-0">
          {/* `key={viewMode}`: buộc React dựng lại cây con mỗi lần đổi chế độ
              xem, nhờ đó hoạt ảnh `.timetable-view` chạy lại. Không khoá theo
              tuần/tháng đang xem — bấm ‹ › sang tuần khác mà lần nào cũng chớp
              một cái thì rối mắt; ở đó trạng thái mờ lúc chờ là đủ. */}
          <div key={viewMode} className="timetable-view" data-testid={`timetable-view-${viewMode}`}>
          {viewMode === "thang" && initial.monthGrid ? (
            <MonthGrid
              grid={initial.monthGrid}
              periods={initial.periods}
              today={initial.today}
              // "Chọn một ngày" chuyển sang lưới tuần chứa ngày đó — lưới
              // tháng chỉ liệt kê tối đa ba tiết mỗi ô, nên đây vẫn là đường
              // để xem trọn một ngày bận.
              onSelectDay={(date) => navigate({ view: "", month: "", week: isoWeekStart(date) })}
              // Y hệt `onSelectCell` của WeekGrid/DayGrid bên dưới, cố ý:
              // `MonthDayCell.cells` đã là `WeekCell[]`, đúng kiểu mà
              // EntryModal và cả đường ghi (`start` → `applyWrite`) đang dùng,
              // nên bấm một tiết ở lưới tháng mở thẳng hộp thoại sửa tại chỗ
              // thay vì bắt đi vòng qua lưới tuần.
              onSelectCell={(cell) => { setError(null); setEditing({ cell, periodId: cell.periodId, date: cell.renderedOn }); }}
            />
          ) : viewMode === "ngay" ? (
            <DayGrid
              grid={initial.grid}
              periods={initial.periods}
              day={day}
              today={initial.today}
              onSelectCell={(cell) => { setError(null); setEditing({ cell, periodId: cell.periodId, date: cell.renderedOn }); }}
              onSelectEmpty={(periodId, date) => { setError(null); setEditing({ cell: null, periodId, date }); }}
            />
          ) : (
            <WeekGrid
              grid={initial.grid}
              periods={initial.periods}
              today={initial.today}
              // Chỉ đánh dấu khi ngày đó thật sự nằm trong tuần đang hiện: sau
              // khi bấm ‹ › sang tuần khác, `day` cũ còn trên URL nhưng không
              // còn cột nào tương ứng, và một dấu chọn "vô hình" thì vô nghĩa.
              selectedDay={dayParam && initial.grid.days.includes(dayParam) ? dayParam : undefined}
              saving={saving}
              onSelectCell={(cell) => { setError(null); setEditing({ cell, periodId: cell.periodId, date: cell.renderedOn }); }}
              onSelectEmpty={(periodId, date) => { setError(null); setEditing({ cell: null, periodId, date }); }}
              onMoveCell={(cell, periodId, date) => start({ intent: "move", cell, periodId, date })}
            />
          )}
          </div>
        </div>
        <aside className="space-y-4 print:hidden">
          <TodayPanel today={initial.today} periods={initial.periods} cells={initial.grid.cells} />
          <WeekSummaryCard summary={initial.grid.summary} />
          <SyncCard
            connected={hasFeedToken}
            zaloConnected={zaloLinked}
            onOpenCalendarSync={() => setSyncDialogOpen(true)}
            onOpenZalo={() => setZaloDialogOpen(true)}
          />
        </aside>
      </div>
      {/* A dragged cell has no modal open to carry an inline error, so a failed
          move surfaces here instead. Editing/delete/create failures show inline
          in whichever dialog is on top (see below), so this never doubles up. */}
      {error && !editing ? (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>
      ) : null}
      {editing ? (
        <EntryModal
          cell={editing.cell}
          slotLabel={slotLabel(period, editing.date)}
          periods={initial.periods}
          startPeriodId={editing.periodId}
          dayCells={cellsOn(initial, editing.date)}
          classOptions={initial.classOptions}
          subjectOptions={initial.subjectOptions}
          saving={saving}
          error={error}
          inert={Boolean(pendingWrite)}
          onSave={(draft) => {
            if (editing.cell) start({ intent: "edit", cell: editing.cell, draft });
            else void createEntry(editing.periodId, editing.date, draft);
          }}
          onDelete={editing.cell ? () => start({ intent: "delete", cell: editing.cell as WeekCell }) : null}
          onClose={() => { setEditing(null); setError(null); }}
        />
      ) : null}
      {pendingWrite ? (
        <ScopeDialog
          mode={pendingWrite.intent === "delete" ? "delete" : "edit"}
          saving={saving}
          error={error}
          onChoose={(scope) => void applyWrite(pendingWrite, scope)}
          onCancel={() => setPendingWrite(null)}
        />
      ) : null}
      {syncDialogOpen ? (
        <CalendarSyncDialog
          feedToken={feedToken}
          onTokenChange={handleFeedTokenChange}
          onClose={() => setSyncDialogOpen(false)}
        />
      ) : null}
      {importDialogOpen ? (
        <ImportDialog
          termId={initial.term.id}
          // Luôn refresh khi đóng, kể cả khi giáo viên bấm Huỷ: lệnh ghi có
          // thể đã chạy xong ở bước trước đó, và một lần render lại máy chủ
          // rẻ hơn nhiều so với việc để lưới hiện lịch cũ.
          onClose={() => { setImportDialogOpen(false); refresh(); }}
        />
      ) : null}
      {periodSettingsOpen ? (
        <PeriodSettingsDialog
          periods={initial.periods}
          onClose={() => setPeriodSettingsOpen(false)}
          // Đổi bảng tiết là đổi CHÍNH CÁC HÀNG của lưới, nên phải nạp lại từ
          // máy chủ chứ không sửa cục bộ — mọi tiết dạy đều tham chiếu period_id.
          onSaved={() => { setPeriodSettingsOpen(false); refresh(); }}
        />
      ) : null}
      {zaloDialogOpen ? (
        <ZaloDialog
          onLinkedChange={setZaloLinked}
          onClose={() => setZaloDialogOpen(false)}
        />
      ) : null}
    </div>
  );
}
