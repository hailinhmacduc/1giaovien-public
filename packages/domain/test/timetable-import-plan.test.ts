import { describe, expect, it } from "vitest";
import { planTimetableImport, type ImportRawRow, type ExistingSlot } from "../src/timetable/import-plan.js";
import type { TimetablePeriod } from "../src/timetable/types.js";

const PERIODS: TimetablePeriod[] = [
  { id: "p1", position: 1, session: "morning", label: "Tiết 1", startTime: "07:00", endTime: "07:45" },
  { id: "p2", position: 2, session: "morning", label: "Tiết 2", startTime: "07:50", endTime: "08:35" },
  { id: "p3", position: 3, session: "morning", label: "Tiết 3", startTime: "08:50", endTime: "09:35" },
];

/** A sheet row with every optional column blank — the shape `readImportWorkbook` produces. */
function raw(rowNumber: number, patch: Partial<ImportRawRow> = {}): ImportRawRow {
  return {
    rowNumber,
    day: "", period: "", kind: "", title: "",
    subjectLabel: "", classLabel: "", room: "", note: "",
    ...patch,
  };
}

function plan(rows: ImportRawRow[], existing: ExistingSlot[] = []) {
  return planTimetableImport({ rows, periods: PERIODS, existing });
}

/** Indexed access under noUncheckedIndexedAccess — names the missing row instead of failing on undefined. */
function row(result: ReturnType<typeof plan>, index: number) {
  const found = result.rows[index];
  if (!found) throw new Error(`expected a planned row at index ${index}, saw ${result.rows.length}`);
  return found;
}

/** Bộ tiết có cả sáng lẫn chiều, nên "Tiết 2" tồn tại ở hai buổi. */
const TWO_SESSION_PERIODS: TimetablePeriod[] = [
  { id: "m1", position: 1, session: "morning", label: "Tiết 1", startTime: "07:00", endTime: "07:45" },
  { id: "m2", position: 2, session: "morning", label: "Tiết 2", startTime: "07:50", endTime: "08:35" },
  { id: "a1", position: 3, session: "afternoon", label: "Tiết 1", startTime: "13:30", endTime: "14:15" },
  { id: "a2", position: 4, session: "afternoon", label: "Tiết 2", startTime: "14:20", endTime: "15:05" },
];

function planTwoSessions(rows: ImportRawRow[]) {
  return planTimetableImport({ rows, periods: TWO_SESSION_PERIODS, existing: [] });
}

describe("nhập Excel khi số tiết đánh lại theo buổi", () => {
  /**
   * CẠM BẪY THẬT, thuộc loại im lặng nguy hiểm nhất. Bản cũ khớp tiết bằng
   * `periods.find(... label === ...)`, nên khi "Tiết 2" tồn tại ở cả sáng lẫn
   * chiều thì nó LUÔN lấy buổi sáng. Giáo viên nhập một file lịch chiều và
   * nhận về cả tuần dạy sai buổi, không một dòng cảnh báo nào.
   */
  it("KHÔNG đoán buổi khi ô chỉ ghi 'Tiết 2' mà có nhiều buổi", () => {
    const result = planTwoSessions([raw(2, { day: "Thứ Hai", period: "Tiết 2", title: "Toán" })]);

    expect(row(result, 0).status).toBe("error");
    expect(row(result, 0).resolved).toBeNull();
    expect(row(result, 0).errors[0]).toContain("có ở nhiều buổi");
    // Thông báo phải CHỈ CÁCH SỬA, không chỉ báo sai.
    expect(row(result, 0).errors[0]).toContain("Chiều");
  });

  it("nhận 'Chiều tiết 2' và khớp đúng tiết buổi chiều", () => {
    const result = planTwoSessions([raw(2, { day: "Thứ Hai", period: "Chiều tiết 2", title: "Toán" })]);

    expect(row(result, 0).status).toBe("new");
    expect(row(result, 0).resolved?.periodId).toBe("a2");
  });

  it("nhận cả khi buổi viết ở cuối, viết tắt, hay không dấu", () => {
    for (const text of ["tiết 2 chiều", "C - Tiết 2", "chieu tiet 2"]) {
      const result = planTwoSessions([raw(2, { day: "Thứ Hai", period: text, title: "Toán" })]);
      expect(row(result, 0).resolved?.periodId, `ô "${text}"`).toBe("a2");
    }
  });

  it("'Sáng tiết 2' vẫn ra tiết buổi sáng", () => {
    const result = planTwoSessions([raw(2, { day: "Thứ Hai", period: "Sáng tiết 2", title: "Toán" })]);
    expect(row(result, 0).resolved?.periodId).toBe("m2");
  });

  it("số trần vẫn khớp theo thứ tự trong ngày — cách duy nhất khỏi phải nói buổi", () => {
    // "4" là tiết thứ tư của cả ngày, tức tiết 2 buổi chiều.
    const result = planTwoSessions([raw(2, { day: "Thứ Hai", period: "4", title: "Toán" })]);
    expect(row(result, 0).resolved?.periodId).toBe("a2");
  });

  it("chỉ có một buổi thì 'Tiết 2' vẫn dùng được như trước", () => {
    // Không được bắt những giáo viên chỉ dạy một buổi phải gõ thêm chữ.
    const result = plan([raw(2, { day: "Thứ Hai", period: "Tiết 2", title: "Toán" })]);
    expect(row(result, 0).status).toBe("new");
    expect(row(result, 0).resolved?.periodId).toBe("p2");
  });
});

describe("planTimetableImport", () => {
  it("accepts a minimal row (Thứ, Tiết, Tên tiết) and defaults the kind to a lesson", () => {
    const result = plan([raw(2, { day: "Thứ Hai", period: "Tiết 1", title: "Toán" })]);

    expect(result.rows).toHaveLength(1);
    expect(row(result, 0).status).toBe("new");
    expect(row(result, 0).errors).toEqual([]);
    expect(row(result, 0).conflictsWith).toEqual([]);
    expect(row(result, 0).resolved).toEqual({
      dayOfWeek: 2, dayLabel: "Thứ Hai",
      periodId: "p1", periodLabel: "Tiết 1",
      kind: "lesson", title: "Toán",
      subjectLabel: null, classLabel: null, room: null, note: null,
    });
  });

  it("reads the same day from the label and from the number", () => {
    const fromLabel = plan([raw(2, { day: "Thứ Ba", period: "1", title: "Toán" })]);
    const fromNumber = plan([raw(2, { day: "3", period: "1", title: "Toán" })]);

    expect(row(fromLabel, 0).resolved?.dayOfWeek).toBe(3);
    expect(row(fromNumber, 0).resolved).toEqual(row(fromLabel, 0).resolved);
  });

  it("ignores case and stray whitespace in the day column", () => {
    const result = plan([raw(2, { day: "  thứ   bảy ", period: "1", title: "Toán" })]);
    expect(row(result, 0).status).toBe("new");
    expect(row(result, 0).resolved?.dayOfWeek).toBe(7);
    expect(row(result, 0).resolved?.dayLabel).toBe("Thứ Bảy");
  });

  it("reads the same period from its label and from its position", () => {
    const fromLabel = plan([raw(2, { day: "2", period: "Tiết 2", title: "Toán" })]);
    const fromPosition = plan([raw(2, { day: "2", period: "2", title: "Toán" })]);

    expect(row(fromLabel, 0).resolved?.periodId).toBe("p2");
    expect(row(fromPosition, 0).resolved).toEqual(row(fromLabel, 0).resolved);
  });

  it("accepts Sunday in every spelling the teacher might type", () => {
    for (const day of ["CN", "cn", "8", "Chủ Nhật", "chủ nhật", "Chu nhat"]) {
      const result = plan([raw(2, { day, period: "1", title: "Dạy thêm" })]);
      expect(row(result, 0).status).toBe("new");
      expect(row(result, 0).errors).toEqual([]);
      expect(row(result, 0).resolved).toMatchObject({ dayOfWeek: 8, dayLabel: "Chủ Nhật" });
    }
  });

  it("still rejects a day number past Sunday", () => {
    const result = plan([raw(2, { day: "9", period: "1", title: "Toán" })]);
    expect(row(result, 0).status).toBe("error");
  });

  it("names the offending value when the day is not a day at all", () => {
    const result = plan([raw(2, { day: "Thứ Chín", period: "1", title: "Toán" })]);
    expect(row(result, 0).errors).toEqual([
      "Thứ không hợp lệ: Thứ Chín. Nhận Thứ Hai…Chủ Nhật, CN hoặc số 2…8.",
    ]);
  });

  it("rejects a period the teacher does not have", () => {
    const result = plan([raw(2, { day: "2", period: "Tiết 9", title: "Toán" })]);
    expect(row(result, 0).status).toBe("error");
    expect(row(result, 0).errors).toEqual(['Không có tiết "Tiết 9" trong bộ tiết của bạn.']);
  });

  it("rejects a kind outside the six and lists the acceptable ones", () => {
    const result = plan([raw(2, { day: "2", period: "1", kind: "Đi họp", title: "Toán" })]);
    expect(row(result, 0).status).toBe("error");
    expect(row(result, 0).errors).toEqual([
      "Loại không hợp lệ: Đi họp. Nhận: Tiết dạy, Hoạt động khác, Sinh hoạt lớp, "
      + "Kiểm tra / Đánh giá, Phụ đạo / Bồi dưỡng, Ôn tập.",
    ]);
  });

  it("reads a kind label regardless of case", () => {
    const result = plan([raw(2, { day: "2", period: "1", kind: "kiểm tra / đánh giá", title: "Giữa kỳ" })]);
    expect(row(result, 0).status).toBe("new");
    expect(row(result, 0).resolved?.kind).toBe("exam");
  });

  it("requires a title", () => {
    const result = plan([raw(2, { day: "2", period: "1", title: "   " })]);
    expect(row(result, 0).status).toBe("error");
    expect(row(result, 0).errors).toEqual(["Thiếu tên tiết."]);
  });

  it("says what is missing when a half-filled row leaves the day or period blank", () => {
    const result = plan([raw(2, { title: "Toán", note: "quên điền thứ và tiết" })]);
    expect(row(result, 0).status).toBe("error");
    expect(row(result, 0).errors).toEqual(["Thiếu thứ.", "Thiếu tiết."]);
  });

  it("collects every problem on a row rather than stopping at the first", () => {
    const result = plan([raw(2, { day: "Thứ Chín", period: "Tiết 9", title: "" })]);
    expect(row(result, 0).status).toBe("error");
    expect(row(result, 0).errors).toHaveLength(3);
  });

  it("rejects a cell longer than the column the database will store it in", () => {
    const result = plan([raw(2, {
      day: "2", period: "1", title: "T".repeat(121), classLabel: "L".repeat(61),
    })]);
    expect(row(result, 0).status).toBe("error");
    expect(row(result, 0).errors).toEqual([
      "Tên tiết quá dài (tối đa 120 ký tự).",
      "Lớp quá dài (tối đa 60 ký tự).",
    ]);
  });

  it("trims the optional columns and turns blanks into nulls", () => {
    const result = plan([raw(2, {
      day: "2", period: "1", title: "  Toán  ",
      subjectLabel: " Toán ", classLabel: " 6A1 ", room: "  ", note: " Mang thước ",
    })]);
    expect(row(result, 0).resolved).toMatchObject({
      title: "Toán", subjectLabel: "Toán", classLabel: "6A1", room: null, note: "Mang thước",
    });
  });

  it("fails the second of two rows claiming the same slot, and leaves the first alone", () => {
    const result = plan([
      raw(2, { day: "2", period: "1", title: "Toán" }),
      raw(3, { day: "Thứ Hai", period: "Tiết 1", title: "Văn" }),
    ]);

    expect(row(result, 0).status).toBe("new");
    expect(row(result, 1).status).toBe("error");
    expect(row(result, 1).errors).toEqual(["Trùng ô với dòng 2 trong file."]);
  });

  it("marks a row that lands on an existing entry as a conflict, naming what is already there", () => {
    const existing: ExistingSlot[] = [
      { entryId: "e1", dayOfWeek: 2, periodId: "p1", title: "Toán cũ", classLabel: "6A1" },
    ];
    const result = plan([raw(2, { day: "2", period: "1", title: "Toán mới" })], existing);

    expect(row(result, 0).status).toBe("conflict");
    expect(row(result, 0).errors).toEqual([]);
    expect(row(result, 0).resolved?.title).toBe("Toán mới");
    expect(row(result, 0).conflictsWith).toEqual([{ entryId: "e1", title: "Toán cũ", classLabel: "6A1" }]);
  });

  it("names every entry already in the slot, not just the first one", () => {
    // Lược đồ cho phép nhiều tiết cùng một ô và lưới tuần vẫn vẽ chồng chúng
    // lên nhau; giấu tiết thứ hai đi thì "Đè lên" sẽ đè hụt.
    const existing: ExistingSlot[] = [
      { entryId: "e1", dayOfWeek: 4, periodId: "p1", title: "Dạy bù Hoá", classLabel: "9A" },
      { entryId: "e2", dayOfWeek: 4, periodId: "p1", title: "Ôn tập", classLabel: null },
      { entryId: "e3", dayOfWeek: 5, periodId: "p1", title: "Ô khác", classLabel: null },
    ];
    const result = plan([raw(2, { day: "Thứ Tư", period: "1", title: "Toán" })], existing);

    expect(row(result, 0).status).toBe("conflict");
    expect(row(result, 0).conflictsWith).toEqual([
      { entryId: "e1", title: "Dạy bù Hoá", classLabel: "9A" },
      { entryId: "e2", title: "Ôn tập", classLabel: null },
    ]);
  });

  it("skips a wholly blank row without counting it", () => {
    const result = plan([
      raw(2, { day: "2", period: "1", title: "Toán" }),
      raw(3),
      raw(4, { day: "  ", period: "", title: "   ", note: "  " }),
    ]);

    expect(result.rows).toHaveLength(1);
    expect(result.summary.total).toBe(1);
  });

  it("counts all four numbers in the summary", () => {
    const existing: ExistingSlot[] = [
      { entryId: "e1", dayOfWeek: 4, periodId: "p1", title: "Văn", classLabel: null },
    ];
    const result = plan([
      raw(2, { day: "2", period: "1", title: "Toán" }),
      raw(3, { day: "3", period: "2", title: "Lý" }),
      raw(4, { day: "Thứ Tư", period: "1", title: "Văn mới" }),
      raw(5, { day: "Thứ Chín", period: "1", title: "Hỏng" }),
      raw(6),
    ], existing);

    expect(result.summary).toEqual({ total: 4, newCount: 2, conflictCount: 1, errorCount: 1 });
  });
});
