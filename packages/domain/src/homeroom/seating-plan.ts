import { compareVietnameseStudentName } from "./student-name.js";

/**
 * Xếp chỗ ngồi: quyết định em nào ngồi ô nào.
 *
 * Tách khỏi tầng truy vấn vì đây là phần giáo viên nhìn thấy và phán xét ngay —
 * "xếp theo tổ" mà các em cùng tổ nằm rải khắp phòng thì tính năng coi như
 * không có. Ở lớp Việt Nam, "xếp theo tổ" nghĩa là **mỗi tổ một dãy bàn**, nên
 * đó là điều hàm này cố làm trước; chỉ khi số dãy không đủ mới lùi về xếp lần
 * lượt trái→phải.
 */

export interface SeatablePlanStudent {
  id: string;
  fullName: string;
  groupName: string | null;
}

export type SeatingMode = "group" | "name";

export interface SeatAssignment {
  row: number;
  col: number;
  studentId: string;
}

const MIN_ROWS = 3;
const MAX_ROWS = 20;
const MAX_COLS = 20;

/**
 * Lưới đủ chỗ cho sĩ số thật.
 *
 * Giữ nguyên số dãy bàn giáo viên chọn và **tự tăng số hàng** cho đủ chỗ.
 * Trước đây màn hình từ chối với câu "Lưới 10×4 chỉ có 40 chỗ, không đủ cho 58
 * học sinh" — vừa bắt giáo viên tự nhẩm phép chia, vừa đếm sai (nó cộng cả ô
 * trống vào sĩ số). Phần mềm biết sĩ số thì phần mềm tự tính.
 */
export function resolveSeatingGrid(input: {
  studentCount: number;
  cols: number;
  rows?: number;
}): { rows: number; cols: number } {
  const cols = clamp(input.cols, 1, MAX_COLS);
  const needed = Math.ceil(Math.max(input.studentCount, 0) / cols);
  const wanted = input.rows == null ? 0 : clamp(input.rows, 1, MAX_ROWS);
  return { rows: clamp(Math.max(wanted, needed, MIN_ROWS), 1, MAX_ROWS), cols };
}

function clamp(value: number, low: number, high: number): number {
  if (!Number.isFinite(value)) return low;
  return Math.min(Math.max(Math.round(value), low), high);
}

/** Tổ theo thứ tự tên; em chưa có tổ dồn về cuối. */
function groupStudents(students: readonly SeatablePlanStudent[]): Array<{ name: string | null; members: SeatablePlanStudent[] }> {
  const byName = new Map<string, SeatablePlanStudent[]>();
  for (const student of students) {
    const key = student.groupName ?? "";
    byName.set(key, [...(byName.get(key) ?? []), student]);
  }
  return [...byName.entries()]
    .sort((a, b) => {
      if (a[0] === "") return 1;
      if (b[0] === "") return -1;
      return a[0].localeCompare(b[0], "vi");
    })
    .map(([name, members]) => ({
      name: name === "" ? null : name,
      members: [...members].sort((a, b) => compareVietnameseStudentName(a.fullName, b.fullName)),
    }));
}

export function planSeating(input: {
  students: readonly SeatablePlanStudent[];
  rows: number;
  cols: number;
  mode: SeatingMode;
}): SeatAssignment[] {
  const rows = clamp(input.rows, 1, MAX_ROWS);
  const cols = clamp(input.cols, 1, MAX_COLS);
  const capacity = rows * cols;
  if (capacity === 0 || input.students.length === 0) return [];

  const groups = groupStudents(input.students);

  if (input.mode === "group") {
    // Mỗi tổ chiếm trọn một hoặc vài dãy liền nhau, lấp từ trên xuống.
    const widths = groups.map((group) => Math.max(1, Math.ceil(group.members.length / rows)));
    if (widths.reduce((total, width) => total + width, 0) <= cols) {
      const out: SeatAssignment[] = [];
      let col = 1;
      for (const [index, group] of groups.entries()) {
        const width = widths[index]!;
        group.members.forEach((student, seat) => {
          out.push({ row: (seat % rows) + 1, col: col + Math.floor(seat / rows), studentId: student.id });
        });
        col += width;
      }
      return out.slice(0, capacity);
    }
  }

  // Lấp lần lượt trái→phải, trên→dưới: theo tổ rồi theo tên, hoặc chỉ theo tên.
  const queue =
    input.mode === "group"
      ? groups.flatMap((group) => group.members)
      : [...input.students].sort((a, b) => compareVietnameseStudentName(a.fullName, b.fullName));

  return queue.slice(0, capacity).map((student, index) => ({
    row: Math.floor(index / cols) + 1,
    col: (index % cols) + 1,
    studentId: student.id,
  }));
}
