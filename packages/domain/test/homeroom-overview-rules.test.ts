import { describe, expect, it } from "vitest";
import {
  attendanceHeadline,
  classAverageAcrossSubjects,
  classAverageNote,
  urgentCaseTasks,
  type OpenAttentionCase,
} from "../src/homeroom/overview-rules.js";

const NOW = "2026-09-16T07:00:00.000Z";

function openCase(over: Partial<OpenAttentionCase> = {}): OpenAttentionCase {
  return {
    id: "case-1",
    studentId: "s-1",
    studentName: "Trần Hữu Dũng",
    riskLevel: "high",
    openedAtIso: "2026-09-01T00:00:00.000Z",
    interventionCount: 0,
    ...over,
  };
}

describe("việc cần xử lý gấp", () => {
  it("hồ sơ đang mở phải thành việc — không được để trang báo 'không có việc gấp'", () => {
    const tasks = urgentCaseTasks([openCase()], NOW);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]!.label).toContain("Trần Hữu Dũng");
    expect(tasks[0]!.tone).toBe("danger");
  });

  it("nói rõ đã bỏ mặc bao lâu, vì đó mới là điều giáo viên cần biết", () => {
    const tasks = urgentCaseTasks([openCase({ openedAtIso: "2026-09-01T00:00:00.000Z" })], NOW);
    expect(tasks[0]!.detail).toContain("15 ngày");
    expect(tasks[0]!.detail).toContain("chưa ghi can thiệp");
    expect(tasks[0]!.daysOpen).toBe(15);
  });

  it("hồ sơ đã có can thiệp thì không còn nói 'chưa ghi can thiệp'", () => {
    const tasks = urgentCaseTasks([openCase({ interventionCount: 2 })], NOW);
    expect(tasks[0]!.detail).not.toContain("chưa ghi can thiệp");
    expect(tasks[0]!.detail).toContain("2 lần can thiệp");
  });

  it("mức rủi ro cao đứng trước, cùng mức thì hồ sơ mở lâu hơn đứng trước", () => {
    const tasks = urgentCaseTasks(
      [
        openCase({ id: "c-watch", riskLevel: "watch", studentName: "C", openedAtIso: "2026-08-01T00:00:00.000Z" }),
        openCase({ id: "c-high-new", riskLevel: "high", studentName: "A", openedAtIso: "2026-09-14T00:00:00.000Z" }),
        openCase({ id: "c-high-old", riskLevel: "high", studentName: "B", openedAtIso: "2026-09-02T00:00:00.000Z" }),
      ],
      NOW,
    );
    expect(tasks.map((t) => t.id)).toEqual(["c-high-old", "c-high-new", "c-watch"]);
  });

  it("hồ sơ mở quá một tuần mà chưa ai động tới thì luôn là mức đỏ, dù rủi ro thấp", () => {
    const stale = urgentCaseTasks([openCase({ riskLevel: "watch", openedAtIso: "2026-09-01T00:00:00.000Z" })], NOW);
    expect(stale[0]!.tone).toBe("danger");
    expect(stale[0]!.stale).toBe(true);

    const fresh = urgentCaseTasks([openCase({ riskLevel: "watch", openedAtIso: "2026-09-15T00:00:00.000Z" })], NOW);
    expect(fresh[0]!.tone).toBe("warning");
    expect(fresh[0]!.stale).toBe(false);
  });

  it("không có hồ sơ nào thì không bịa ra việc", () => {
    expect(urgentCaseTasks([], NOW)).toEqual([]);
  });
});

describe("KPI chuyên cần", () => {
  it("lấy tỉ lệ cả tuần chứ không phải riêng hôm nay — sáng nào cũng trống thì vô dụng", () => {
    const h = attendanceHeadline({ weekPresent: 180, weekTotal: 190, weekSessions: 5, todayTaken: false, todaySessionLabel: null });
    expect(h.value).toBe("94,7%");
    expect(h.hint).toContain("5 buổi");
  });

  it("nói rõ hôm nay đã điểm danh chưa, và điểm danh buổi nào", () => {
    const done = attendanceHeadline({ weekPresent: 36, weekTotal: 38, weekSessions: 1, todayTaken: true, todaySessionLabel: "Tiết 1" });
    expect(done.todayLine).toBe("Hôm nay đã điểm danh · Tiết 1");

    const notYet = attendanceHeadline({ weekPresent: 36, weekTotal: 38, weekSessions: 1, todayTaken: false, todaySessionLabel: null });
    expect(notYet.todayLine).toBe("Hôm nay chưa điểm danh");
  });

  it("cả tuần chưa có buổi nào thì nói thẳng là chưa có dữ liệu, không hiện 0%", () => {
    const h = attendanceHeadline({ weekPresent: 0, weekTotal: 0, weekSessions: 0, todayTaken: false, todaySessionLabel: null });
    expect(h.value).toBe("—");
    expect(h.hint).toContain("Chưa có buổi điểm danh nào trong 7 ngày");
  });
});

describe("điểm trung bình lớp", () => {
  it("trống thì phải nói vì sao trống, không để dấu gạch câm", () => {
    expect(classAverageNote(null, ["Toán", "Ngữ văn"])).toBe("Chưa tính được — còn thiếu điểm: Toán, Ngữ văn");
  });

  it("thiếu quá nhiều môn thì rút gọn cho khỏi tràn dòng", () => {
    const note = classAverageNote(null, ["Toán", "Ngữ văn", "Tiếng Anh", "Lịch sử và Địa lí", "Công nghệ"]);
    expect(note).toBe("Chưa tính được — còn thiếu điểm: Toán, Ngữ văn, Tiếng Anh và 2 môn nữa");
  });

  it("chưa mở bảng điểm nào thì nói đúng như vậy", () => {
    expect(classAverageNote(null, [])).toBe("Chưa tính được — chưa mở bảng điểm môn nào");
  });

  it("có điểm rồi thì trả về nhãn bình thường", () => {
    expect(classAverageNote(7.6, [])).toBe("Trung bình toàn lớp");
  });
});

describe("điểm trung bình lớp tính theo từng môn", () => {
  const cols = (prefix: string) => [
    { id: `${prefix}-tx1`, kind: "REGULAR", sequenceNo: 1 },
    { id: `${prefix}-tx2`, kind: "REGULAR", sequenceNo: 2 },
    { id: `${prefix}-gk`, kind: "MIDTERM", sequenceNo: null },
    { id: `${prefix}-ck`, kind: "FINAL", sequenceNo: null },
  ];

  it("không trộn cột của hai môn vào một phép tính", () => {
    // Toán 8 điểm đều, Mĩ thuật 6 điểm đều ⇒ trung bình mỗi em là 7,0.
    const scores: Record<string, number> = {};
    for (const c of cols("toan")) scores[c.id] = 8;
    for (const c of cols("mt")) scores[c.id] = 6;
    const result = classAverageAcrossSubjects({
      studentIds: ["a", "b"],
      subjects: [
        { subjectId: "toan", txCount: 2, columns: cols("toan") },
        { subjectId: "mt", txCount: 2, columns: cols("mt") },
      ],
      scoreAt: (_student, columnId) => scores[columnId] ?? null,
    });
    expect(result).toEqual({ average: 7, incompleteSubjectIds: [] });
  });

  it("thiếu một ô của một em thì cả môn đó vào danh sách còn thiếu và trung bình để trống", () => {
    const result = classAverageAcrossSubjects({
      studentIds: ["a", "b"],
      subjects: [
        { subjectId: "toan", txCount: 2, columns: cols("toan") },
        { subjectId: "mt", txCount: 2, columns: cols("mt") },
      ],
      scoreAt: (student, columnId) => (student === "b" && columnId === "mt-ck" ? null : 7),
    });
    expect(result.average).toBeNull();
    expect(result.incompleteSubjectIds).toEqual(["mt"]);
  });

  it("chỉ lấy đúng số cột TX của môn đó, cột TX thừa không kéo điểm xuống", () => {
    // Môn 35 tiết chỉ dùng TX1–TX2; TX3 để trống không được tính là thiếu.
    const columns = [...cols("cn"), { id: "cn-tx3", kind: "REGULAR", sequenceNo: 3 }];
    const result = classAverageAcrossSubjects({
      studentIds: ["a"],
      subjects: [{ subjectId: "cn", txCount: 2, columns }],
      scoreAt: (_student, columnId) => (columnId === "cn-tx3" ? null : 9),
    });
    expect(result.average).toBe(9);
  });

  it("chưa mở bảng điểm môn nào thì không báo môn nào thiếu", () => {
    expect(classAverageAcrossSubjects({ studentIds: ["a"], subjects: [], scoreAt: () => null }))
      .toEqual({ average: null, incompleteSubjectIds: [] });
  });
});
