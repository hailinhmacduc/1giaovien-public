/**
 * Màn Tổng quan được phép nói gì với giáo viên chủ nhiệm.
 *
 * Tách khỏi tầng truy vấn vì đây là phần dễ sai nhất và hậu quả nặng nhất: ô
 * "Hôm nay cần chú ý" từng chỉ gom học sinh nghỉ trong ngày, nên nó báo "không
 * có việc nào cần xử lý gấp 👏" trong khi ba hồ sơ rủi ro vẫn đang mở và chưa
 * ai ghi một lần can thiệp nào. Một dòng trấn an sai còn tệ hơn là không có
 * dòng nào.
 */

import { calculateSecondarySemesterAverage } from "./gradebook-policy.js";

export type AttentionRiskLevel = "high" | "medium" | "watch" | "low" | (string & {});

export interface OpenAttentionCase {
  id: string;
  studentId: string;
  studentName: string;
  riskLevel: AttentionRiskLevel;
  /** Lúc hồ sơ được mở, ISO-8601. */
  openedAtIso: string;
  /** Số lần can thiệp đã ghi cho hồ sơ này. */
  interventionCount: number;
}

export interface UrgentTask {
  id: string;
  studentId: string;
  key: string;
  label: string;
  detail: string;
  tone: "danger" | "warning";
  daysOpen: number;
  /** Mở quá một tuần mà chưa ghi can thiệp nào. */
  stale: boolean;
}

/** Quá mốc này mà chưa ai động tới thì coi là bỏ quên, bất kể mức rủi ro. */
const STALE_DAYS = 7;

const RISK_ORDER: Record<string, number> = { high: 0, medium: 1, watch: 2, low: 3 };

function daysBetween(fromIso: string, toIso: string): number {
  const from = Date.parse(fromIso);
  const to = Date.parse(toIso);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return 0;
  return Math.max(0, Math.floor((to - from) / 86_400_000));
}

/**
 * Hồ sơ đang mở → việc cần xử lý, hồ sơ nặng và bị bỏ quên lâu nhất lên trước.
 *
 * Phần chữ luôn nói **đã bao lâu** và **đã làm gì chưa**; biết "em Dũng mức
 * cao" mà không biết hồ sơ đã nằm đó mười lăm ngày thì không đủ để giáo viên
 * quyết định hôm nay có gọi phụ huynh hay không.
 */
export function urgentCaseTasks(cases: readonly OpenAttentionCase[], nowIso: string): UrgentTask[] {
  return cases
    .map((item) => {
      const daysOpen = daysBetween(item.openedAtIso, nowIso);
      const stale = daysOpen >= STALE_DAYS && item.interventionCount === 0;
      const done = item.interventionCount > 0
        ? `đã ghi ${item.interventionCount} lần can thiệp`
        : "chưa ghi can thiệp nào";
      return {
        risk: item.riskLevel,
        task: {
          id: item.id,
          studentId: item.studentId,
          key: `case:${item.id}`,
          label: `Hỗ trợ em ${item.studentName}`,
          detail: `Hồ sơ mở ${daysOpen} ngày, ${done}`,
          tone: (item.riskLevel === "high" || stale ? "danger" : "warning") as UrgentTask["tone"],
          daysOpen,
          stale,
        },
      };
    })
    .sort((a, b) => {
      const byRisk = (RISK_ORDER[a.risk] ?? 9) - (RISK_ORDER[b.risk] ?? 9);
      return byRisk !== 0 ? byRisk : b.task.daysOpen - a.task.daysOpen;
    })
    .map((entry) => entry.task);
}

export interface AttendanceHeadlineInput {
  weekPresent: number;
  weekTotal: number;
  weekSessions: number;
  todayTaken: boolean;
  /** Tên buổi đã điểm danh hôm nay, ví dụ "Tiết 1". */
  todaySessionLabel: string | null;
}

export interface AttendanceHeadline {
  value: string;
  hint: string;
  todayLine: string;
}

/**
 * Con số chuyên cần trên Tổng quan.
 *
 * Trước đây nó chỉ đọc buổi của **hôm nay** và chỉ mã `day`, nên sáng nào chưa
 * điểm danh là hiện "—", còn lớp nào điểm danh theo tiết thì trống vĩnh viễn.
 * Lấy tỉ lệ bảy ngày làm con số chính, còn tình trạng hôm nay để riêng một
 * dòng — đó là hai câu hỏi khác nhau.
 */
export function attendanceHeadline(input: AttendanceHeadlineInput): AttendanceHeadline {
  const todayLine = input.todayTaken
    ? `Hôm nay đã điểm danh${input.todaySessionLabel ? ` · ${input.todaySessionLabel}` : ""}`
    : "Hôm nay chưa điểm danh";

  if (input.weekTotal <= 0 || input.weekSessions <= 0) {
    return { value: "—", hint: "Chưa có buổi điểm danh nào trong 7 ngày", todayLine };
  }

  const rate = (input.weekPresent / input.weekTotal) * 100;
  return {
    value: `${rate.toFixed(1).replace(".", ",")}%`,
    hint: `7 ngày gần nhất · ${input.weekSessions} buổi`,
    todayLine,
  };
}

/**
 * Dòng nhỏ dưới điểm trung bình lớp. Một dấu gạch câm buộc giáo viên tự đoán
 * vì sao trống; nói thẳng còn thiếu môn nào thì họ biết đi đâu để sửa.
 */
export function classAverageNote(average: number | null, missingSubjects: readonly string[]): string {
  if (average !== null) return "Trung bình toàn lớp";
  if (missingSubjects.length === 0) return "Chưa tính được — chưa mở bảng điểm môn nào";
  const shown = missingSubjects.slice(0, 3).join(", ");
  const rest = missingSubjects.length - 3;
  return rest > 0
    ? `Chưa tính được — còn thiếu điểm: ${shown} và ${rest} môn nữa`
    : `Chưa tính được — còn thiếu điểm: ${shown}`;
}

export interface ClassAverageSubject {
  subjectId: string;
  /** Số cột TX được tính theo TT22 cho RIÊNG môn này (suy từ số tiết/năm). */
  txCount: number;
  columns: ReadonlyArray<{ id: string; kind: string; sequenceNo: number | null }>;
}

export interface ClassAverageResult {
  average: number | null;
  /** Môn còn thiếu điểm của ít nhất một em — lý do điểm trung bình còn trống. */
  incompleteSubjectIds: string[];
}

/**
 * Điểm trung bình toàn lớp, tính **theo từng môn rồi mới gộp**.
 *
 * Bản trước gom cột của mọi môn vào chung một mảng, lấy bốn cột TX đầu tiên
 * cùng một cột Giữa kỳ và một cột Cuối kỳ bất kỳ — nghĩa là trộn điểm Toán với
 * điểm Mĩ thuật rồi gọi đó là điểm trung bình. Con số ra được không sai lệch
 * một chút, nó không có nghĩa gì cả; và khi các cột bốc nhầm chưa có điểm thì
 * màn hình báo "còn thiếu điểm" ở những môn đã nhập đủ.
 *
 * Trả `null` chừng nào còn một em thiếu điểm ở một môn — giống hệt màn Xếp
 * loại (Điều 9). Hai màn phải nói cùng một câu về cùng một lớp; một con số
 * trung bình chỉ dựa trên vài em là con số không so sánh được với gì.
 */
export function classAverageAcrossSubjects(input: {
  studentIds: readonly string[];
  subjects: readonly ClassAverageSubject[];
  scoreAt: (studentId: string, columnId: string) => number | null;
}): ClassAverageResult {
  if (input.studentIds.length === 0 || input.subjects.length === 0) {
    return { average: null, incompleteSubjectIds: [] };
  }

  const incomplete: string[] = [];
  const totalByStudent = new Map<string, number[]>();

  for (const subject of input.subjects) {
    const tx = subject.columns
      .filter((column) => column.kind === "REGULAR")
      .slice()
      .sort((a, b) => (a.sequenceNo ?? 0) - (b.sequenceNo ?? 0))
      .slice(0, subject.txCount);
    const midterm = subject.columns.find((column) => column.kind === "MIDTERM");
    const final = subject.columns.find((column) => column.kind === "FINAL");

    let subjectComplete = tx.length > 0 && !!midterm && !!final;
    const averages = new Map<string, number>();
    if (subjectComplete) {
      for (const studentId of input.studentIds) {
        const average = calculateSecondarySemesterAverage({
          tx: tx.map((column) => input.scoreAt(studentId, column.id)),
          midterm: input.scoreAt(studentId, midterm!.id),
          final: input.scoreAt(studentId, final!.id),
        });
        if (average === null) { subjectComplete = false; break; }
        averages.set(studentId, average);
      }
    }

    if (!subjectComplete) { incomplete.push(subject.subjectId); continue; }
    for (const [studentId, average] of averages) {
      totalByStudent.set(studentId, [...(totalByStudent.get(studentId) ?? []), average]);
    }
  }

  if (incomplete.length > 0) return { average: null, incompleteSubjectIds: incomplete };

  const perStudent = input.studentIds
    .map((studentId) => totalByStudent.get(studentId) ?? [])
    .filter((list) => list.length > 0)
    .map((list) => list.reduce((total, value) => total + value, 0) / list.length);
  if (perStudent.length === 0) return { average: null, incompleteSubjectIds: [] };

  const mean = perStudent.reduce((total, value) => total + value, 0) / perStudent.length;
  return { average: Math.round(mean * 10) / 10, incompleteSubjectIds: [] };
}
