"use client";

import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw, Users, UserRound } from "../ui/icons.js";
import { Card } from "../ui/card.js";
import { Button } from "../ui/button.js";
import { StudentAvatar } from "./student-avatar.js";

interface SeatCell {
  id: string;
  row_no: number;
  col_no: number;
  student_id: string | null;
  student_name: string | null;
  /** Để ảnh vẽ đúng giới tính; phải khớp SeatCell ở lib/homeroom/seating.ts. */
  gender: string | null;
  group_name: string | null;
  color_token: string | null;
}
interface BenchStudent {
  id: string;
  full_name: string;
  gender: string | null;
  group_name: string | null;
  color_token: string | null;
}
export interface LayoutView {
  layoutId: string;
  name: string;
  rows: number;
  cols: number;
  seats: SeatCell[];
  unseated: BenchStudent[];
}

/** Một người, đủ dữ liệu để vẽ vào một ô bàn. */
interface Occupant {
  student_id: string;
  student_name: string;
  gender: string | null;
  group_name: string | null;
  color_token: string | null;
}

const GROUP_COLORS: Record<string, string> = {
  brand: "bg-brand-50 border-brand-300 text-brand-700",
  teal: "bg-teal-50 border-teal-300 text-teal-700",
  amber: "bg-amber-50 border-amber-300 text-amber-700",
  violet: "bg-violet-50 border-violet-300 text-violet-700",
  rose: "bg-rose-50 border-rose-300 text-rose-700",
  emerald: "bg-emerald-50 border-emerald-300 text-emerald-700",
};

function seatColor(token: string | null): string {
  return (token && GROUP_COLORS[token]) || "bg-canvas-50 border-canvas-300 text-ink-700";
}

function occupantOfSeat(seat: SeatCell): Occupant | null {
  return seat.student_id
    ? {
        student_id: seat.student_id,
        student_name: seat.student_name ?? "Học sinh",
        gender: seat.gender,
        group_name: seat.group_name,
        color_token: seat.color_token,
      }
    : null;
}

const emptySeat = (seat: SeatCell): SeatCell =>
  ({ ...seat, student_id: null, student_name: null, gender: null, group_name: null, color_token: null });

const fillSeat = (seat: SeatCell, who: Occupant): SeatCell => ({ ...seat, ...who });

/**
 * Chuyển một em tới ô `targetId`, tính **ngay trên máy** theo đúng luật của RPC
 * `homeroom_move_seat`: ô trống thì chuyển tới, ô có người thì hai em đổi chỗ,
 * còn em đang ở danh sách chờ mà ngồi vào ô có người thì người kia ra chờ.
 *
 * Phải khớp từng nhánh với RPC, vì màn hình vẽ kết quả này TRƯỚC khi server trả
 * lời — lệch một nhánh là giáo viên thấy một đằng, sổ lưu một nẻo.
 */
export function moveStudentLocally(layout: LayoutView, studentId: string, targetId: string): LayoutView {
  const target = layout.seats.find((seat) => seat.id === targetId);
  if (!target || !studentId || target.student_id === studentId) return layout;

  const source = layout.seats.find((seat) => seat.student_id === studentId) ?? null;
  const bench = layout.unseated.find((student) => student.id === studentId) ?? null;
  const mover: Occupant | null = source
    ? occupantOfSeat(source)
    : bench
      ? { student_id: bench.id, student_name: bench.full_name, gender: bench.gender, group_name: bench.group_name, color_token: bench.color_token }
      : null;
  if (!mover) return layout;

  const displaced = occupantOfSeat(target);
  const seats = layout.seats.map((seat) => {
    if (seat.id === target.id) return fillSeat(seat, mover);
    if (source && seat.id === source.id) return displaced ? fillSeat(seat, displaced) : emptySeat(seat);
    return seat;
  });

  let unseated = layout.unseated;
  if (!source) {
    unseated = unseated.filter((student) => student.id !== studentId);
    if (displaced) {
      unseated = [
        ...unseated,
        {
          id: displaced.student_id,
          full_name: displaced.student_name,
          gender: displaced.gender,
          group_name: displaced.group_name,
          color_token: displaced.color_token,
        },
      ].sort((a, b) => a.full_name.localeCompare(b.full_name, "vi"));
    }
  }

  return { ...layout, seats, unseated };
}

const MODE_LABEL: Record<string, string> = {
  group: "Đã xếp theo tổ",
  name: "Đã xếp theo danh sách",
  empty: "Đã dọn trống sơ đồ",
};

/**
 * Sơ đồ chỗ ngồi.
 *
 * Kéo–thả phải mượt, nên mỗi lần thả màn hình **vẽ lại ngay** rồi mới gửi yêu
 * cầu đi; hỏng thì trả về trạng thái cũ và báo. Bản trước chờ hai lượt đi–về
 * (ghi xong rồi tải lại toàn bộ sơ đồ) mới nhúc nhích, nên thao tác nào cũng
 * thấy khựng.
 */
export function SeatingGrid({ classId, initial }: { classId: string; initial: LayoutView }) {
  const [layout, setLayout] = useState<LayoutView>(initial);
  const [selected, setSelected] = useState<string | null>(null);
  const [dragOverSeat, setDragOverSeat] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [colsInput, setColsInput] = useState(String(initial.cols || 4));
  const [rowsInput, setRowsInput] = useState(String(initial.rows || 6));

  useEffect(() => {
    setLayout(initial);
    setColsInput(String(initial.cols || 4));
    setRowsInput(String(initial.rows || 6));
  }, [initial]);

  const seatedCount = useMemo(() => layout.seats.filter((seat) => seat.student_id).length, [layout.seats]);
  const totalStudents = seatedCount + layout.unseated.length;

  const grid = useMemo(() => {
    const rows: SeatCell[][] = Array.from({ length: layout.rows }, () => []);
    for (const seat of layout.seats) {
      const row = rows[seat.row_no - 1];
      if (row) row.push(seat);
    }
    for (const row of rows) row.sort((a, b) => a.col_no - b.col_no);
    return rows;
  }, [layout.seats, layout.rows]);

  /** Vẽ trước, gửi sau. Hỏng thì trả về đúng trạng thái trước đó. */
  const moveStudent = useCallback(
    async (studentId: string, target: SeatCell) => {
      const before = layout;
      const next = moveStudentLocally(layout, studentId, target.id);
      if (next === layout) return;
      setLayout(next);
      setSelected(null);
      setError(null);
      try {
        const res = await fetch(`/api/homeroom/seating/${classId}/move`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ layoutId: layout.layoutId, studentId, row: target.row_no, col: target.col_no }),
        });
        if (!res.ok) throw new Error("move failed");
      } catch {
        setLayout(before);
        setError("Không lưu được chỗ ngồi. Sơ đồ đã trở lại như cũ.");
      }
    },
    [classId, layout],
  );

  const onSeatActivate = useCallback(
    (seat: SeatCell) => {
      if (!selected) {
        if (seat.student_id) setSelected(seat.student_id);
        return;
      }
      if (seat.student_id === selected) {
        setSelected(null);
        return;
      }
      void moveStudent(selected, seat);
    },
    [moveStudent, selected],
  );

  const onSeatDrop = useCallback(
    (seat: SeatCell, studentId: string) => {
      setDragOverSeat(null);
      if (studentId) void moveStudent(studentId, seat);
    },
    [moveStudent],
  );

  async function rebuild(mode: "group" | "name" | "empty") {
    setBusy(true);
    setError(null);
    setNotice(null);
    const askedRows = Number(rowsInput);
    try {
      const res = await fetch(`/api/homeroom/seating/${classId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cols: Number(colsInput) || 4,
          rows: Number.isFinite(askedRows) ? askedRows : undefined,
          mode,
          name: "Sơ đồ lớp",
        }),
      });
      if (!res.ok) throw new Error("rebuild failed");
      const next = (await res.json()) as LayoutView;
      setLayout(next);
      setColsInput(String(next.cols));
      setRowsInput(String(next.rows));
      setNotice(
        `${MODE_LABEL[mode]} — lưới ${next.rows} hàng × ${next.cols} dãy${next.rows > askedRows ? " (đã tự thêm hàng cho đủ chỗ)" : ""}.`,
      );
    } catch {
      setError("Không dựng lại được sơ đồ. Vui lòng thử lại.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4 lg:flex-row">
      <Card className="flex-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-ink-900">{layout.name}</h2>
            <p className="text-xs text-ink-500">
              {layout.rows} hàng × {layout.cols} dãy bàn · đã xếp {seatedCount}/{totalStudents} em
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1 text-xs text-ink-600">
              Số dãy bàn
              <input aria-label="Số dãy bàn" type="number" min={1} max={20} value={colsInput} onChange={(event) => setColsInput(event.target.value)} className="w-16 rounded border border-canvas-300 px-1 py-1 text-center text-sm" />
            </label>
            <label className="flex flex-col gap-1 text-xs text-ink-600">
              Số hàng
              <input aria-label="Số hàng" type="number" min={1} max={20} value={rowsInput} onChange={(event) => setRowsInput(event.target.value)} className="w-16 rounded border border-canvas-300 px-1 py-1 text-center text-sm" />
            </label>
            <Button onClick={() => rebuild("group")} disabled={busy}>
              <Users className="h-4 w-4" aria-hidden="true" /> Xếp theo tổ
            </Button>
            <Button variant="secondary" onClick={() => rebuild("name")} disabled={busy}>
              <RefreshCw className="h-4 w-4" aria-hidden="true" /> Xếp theo danh sách
            </Button>
            <Button variant="secondary" onClick={() => rebuild("empty")} disabled={busy}>Dọn trống</Button>
          </div>
        </div>
        {/* Mốc hướng của sơ đồ: thiếu nó thì không biết hàng nào là hàng đầu,
            và bản in dán lên tường cũng không đọc được chiều. */}
        <p className="hr-board-strip mt-3">Bảng · Bàn giáo viên</p>
        {error ? <p role="alert" className="mt-2 text-sm text-rose-600">{error}</p> : null}
        {notice && !error ? <p className="mt-2 text-sm text-ink-500">{notice}</p> : null}
        <div className="mt-4 flex flex-col gap-2" role="grid" aria-label="Sơ đồ chỗ ngồi">
          {grid.map((row, index) => (
            <div key={index} className="flex justify-center gap-2" role="row">
              {row.map((seat) => (
                <SeatButton
                  key={seat.id}
                  seat={seat}
                  selected={!!selected && seat.student_id === selected}
                  dragOver={dragOverSeat === seat.id}
                  onActivate={onSeatActivate}
                  onDropStudent={onSeatDrop}
                  onDragEnterSeat={setDragOverSeat}
                  onDragStartStudent={setSelected}
                />
              ))}
            </div>
          ))}
        </div>
      </Card>

      <Card className="w-full lg:w-64">
        <h3 className="text-sm font-semibold text-ink-900">Chưa xếp chỗ ({layout.unseated.length})</h3>
        <p className="mt-1 text-xs text-ink-500">Kéo vào một ô, hoặc chọn em rồi bấm vào ô.</p>
        <ul className="mt-3 space-y-1">
          {layout.unseated.map((student) => (
            <li key={student.id}>
              <button
                type="button"
                onClick={() => setSelected(selected === student.id ? null : student.id)}
                draggable
                onDragStart={(event) => {
                  event.dataTransfer.setData("text/plain", student.id);
                  event.dataTransfer.effectAllowed = "move";
                  setSelected(student.id);
                }}
                onDragEnd={() => setDragOverSeat(null)}
                className={`flex w-full items-center gap-2 rounded-lg border px-2 py-1.5 text-left text-xs ${seatColor(student.color_token)} ${selected === student.id ? "ring-2 ring-brand-500" : ""}`}
              >
                <StudentAvatar seed={student.id} name={student.full_name} gender={student.gender} size="sm" />
                <span className="truncate">{student.full_name}</span>
              </button>
            </li>
          ))}
          {layout.unseated.length === 0 ? (
            <li className="flex items-center gap-2 text-xs text-ink-400">
              <UserRound className="h-4 w-4" aria-hidden="true" /> Tất cả đã có chỗ.
            </li>
          ) : null}
        </ul>
      </Card>
    </div>
  );
}

/**
 * Một ô bàn. Tách riêng và bọc `memo` để lúc rê chuột qua sơ đồ chỉ hai ô đổi
 * viền phải vẽ lại, thay vì cả bốn mươi ô cùng ảnh học sinh bên trong.
 */
const SeatButton = memo(function SeatButton({
  seat,
  selected,
  dragOver,
  onActivate,
  onDropStudent,
  onDragEnterSeat,
  onDragStartStudent,
}: {
  seat: SeatCell;
  selected: boolean;
  dragOver: boolean;
  onActivate: (seat: SeatCell) => void;
  onDropStudent: (seat: SeatCell, studentId: string) => void;
  onDragEnterSeat: (seatId: string | null) => void;
  onDragStartStudent: (studentId: string) => void;
}) {
  return (
    <button
      type="button"
      role="gridcell"
      onClick={() => onActivate(seat)}
      draggable={!!seat.student_id}
      onDragStart={(event) => {
        if (!seat.student_id) return;
        event.dataTransfer.setData("text/plain", seat.student_id);
        event.dataTransfer.effectAllowed = "move";
        onDragStartStudent(seat.student_id);
      }}
      onDragEnter={() => onDragEnterSeat(seat.id)}
      onDragOver={(event) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
      }}
      onDragLeave={(event) => {
        // Rời hẳn ô mới tắt viền; con trỏ đi qua ảnh bên trong không tính.
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onDragEnterSeat(null);
      }}
      onDragEnd={() => onDragEnterSeat(null)}
      onDrop={(event) => {
        event.preventDefault();
        onDropStudent(seat, event.dataTransfer.getData("text/plain"));
      }}
      aria-label={seat.student_name ? `Chỗ ${seat.row_no}-${seat.col_no}: ${seat.student_name}` : `Chỗ trống ${seat.row_no}-${seat.col_no}`}
      className={`hr-desk ${seatColor(seat.color_token)} ${selected ? "hr-desk-on" : ""} ${dragOver ? "hr-desk-drop" : ""} ${!seat.student_id ? "hr-desk-empty" : ""}`}
    >
      {seat.student_name ? (
        <>
          <StudentAvatar seed={seat.student_id ?? ""} name={seat.student_name} gender={seat.gender} size="sm" />
          <b className="line-clamp-2 min-w-0 font-semibold">{seat.student_name}</b>
        </>
      ) : (
        <span>Trống</span>
      )}
    </button>
  );
});
