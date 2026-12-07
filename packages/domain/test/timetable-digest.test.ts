import { describe, expect, it } from "vitest";
import { buildDailyDigest, ZALO_MESSAGE_LIMIT, type DigestLesson } from "../src/timetable/digest.js";
import { vietnamDateOf, vietnamTimeOf, vietnameseDayLabel } from "../src/timetable/vietnam-clock.js";
import * as domain from "../src/index.js";

function lesson(overrides: Partial<DigestLesson> = {}): DigestLesson {
  return {
    periodLabel: "Tiết 1",
    startTime: "07:00",
    endTime: "07:45",
    title: "Hoá",
    classLabel: "8A1",
    room: "204",
    ...overrides,
  };
}

describe("buildDailyDigest", () => {
  it("trả null khi cả ngày không có tiết nào", () => {
    // Ngày trống thì không gửi gì: một tin "hôm nay không có gì" lặp lại mỗi
    // ngày nghỉ là làm phiền, nên null ở đây nghĩa là "bỏ qua, đừng gửi".
    expect(buildDailyDigest({ date: "2026-09-13", dayLabel: "Chủ Nhật", lessons: [] })).toBeNull();
  });

  it("dựng đúng từng dòng cho một ngày có hai tiết", () => {
    const digest = buildDailyDigest({
      date: "2026-09-09",
      dayLabel: "Thứ Tư",
      lessons: [
        lesson(),
        lesson({
          periodLabel: "Tiết 6", startTime: "13:30", endTime: "14:15",
          title: "Ôn tập", classLabel: "9A1", room: "301",
        }),
      ],
    });

    // Mẫu này do chủ dự án duyệt nguyên văn — giữ đúng từng ký tự, kể cả 📢,
    // ✅ và đường kẻ bám sát khối cuối bằng một xuống dòng.
    expect(digest).toBe(
      "📢 Lịch dạy hôm nay — Thứ Tư, 09/09/2026\n" +
      "\n" +
      "✅ Tiết 1 · 07:00–07:45\n" +
      "Hoá · Lớp 8A1 · P.204\n" +
      "\n" +
      "✅ Tiết 6 · 13:30–14:15\n" +
      "Ôn tập · Lớp 9A1 · P.301\n" +
      "---------\n" +
      "Tổng: 2 tiết",
    );
  });

  it("bỏ hẳn dấu · thừa khi thiếu lớp hoặc phòng", () => {
    const digest = buildDailyDigest({
      date: "2026-09-09",
      dayLabel: "Thứ Tư",
      lessons: [
        lesson({ classLabel: null, room: null, title: "Sinh hoạt lớp" }),
        lesson({ periodLabel: "Tiết 2", classLabel: "8A1", room: null, title: "Hoá" }),
        lesson({ periodLabel: "Tiết 3", classLabel: null, room: "204", title: "Lý" }),
      ],
    });

    expect(digest).toContain("\nSinh hoạt lớp\n");
    expect(digest).toContain("\nHoá · Lớp 8A1\n");
    expect(digest).toContain("\nLý · P.204\n");
    expect(digest).not.toContain("· ·");
    expect(digest).not.toContain(" · \n");
    expect(digest).not.toContain("null");
  });

  it("không nhân đôi tiền tố khi giáo viên đã tự gõ P. hoặc Phòng", () => {
    // Ô nhập gợi ý "Ví dụ: 101" nhưng file mẫu Excel điền sẵn "P.101": cả hai
    // cách gõ đều có thật trong dữ liệu, bản tin phải chịu được cả hai.
    const digest = buildDailyDigest({
      date: "2026-09-09",
      dayLabel: "Thứ Tư",
      lessons: [
        lesson({ room: "101" }),
        lesson({ periodLabel: "Tiết 2", room: "P.101" }),
        lesson({ periodLabel: "Tiết 3", room: "p.102" }),
        lesson({ periodLabel: "Tiết 4", room: "Phòng thí nghiệm" }),
        lesson({ periodLabel: "Tiết 5", room: "  203  " }),
      ],
    });

    expect(digest).toContain("· P.101\n");
    expect(digest).toContain("· p.102\n");
    expect(digest).toContain("· Phòng thí nghiệm\n");
    expect(digest).toContain("· P.203\n");
    expect(digest).not.toContain("P.P.");
    expect(digest).not.toContain("P.Phòng");
  });

  it("coi phòng chỉ có khoảng trắng như không có phòng", () => {
    const digest = buildDailyDigest({
      date: "2026-09-09", dayLabel: "Thứ Tư", lessons: [lesson({ room: "   ", classLabel: "8A1" })],
    });

    expect(digest).toContain("\nHoá · Lớp 8A1\n");
    expect(digest).not.toContain("P.");
  });

  it("đếm đúng tổng số tiết", () => {
    const digest = buildDailyDigest({
      date: "2026-09-09",
      dayLabel: "Thứ Tư",
      lessons: [lesson(), lesson({ periodLabel: "Tiết 2" }), lesson({ periodLabel: "Tiết 3" })],
    });

    expect(digest?.endsWith("Tổng: 3 tiết")).toBe(true);
  });

  it("cắt bớt để luôn ≤ 2000 ký tự và kết bằng dòng còn lại", () => {
    // Đây là lý do hàm này tồn tại: sendMessage của Zalo từ chối thân tin nhắn
    // dài hơn 2000 ký tự, và 8 tiết với tên lớp dài là chạm tới thật.
    const long =
      "Chuyên đề bồi dưỡng học sinh giỏi môn Hoá học lớp 9 — buổi ôn tập tổng hợp " +
      "chương Kim loại và Phi kim, có kiểm tra 15 phút đầu giờ và chấm chéo bài";
    const lessons = Array.from({ length: 8 }, (_, index) =>
      lesson({
        periodLabel: `Tiết ${index + 1}`,
        title: `${long} ${index + 1}`,
        classLabel: `Lớp chuyên Hoá khối 9 phòng thí nghiệm số ${index + 1}`,
        room: `Phòng thí nghiệm Hoá học tầng ${index + 1} nhà B khu giảng đường`,
      }),
    );

    const digest = buildDailyDigest({ date: "2026-09-09", dayLabel: "Thứ Tư", lessons });

    expect(digest).not.toBeNull();
    expect(digest!.length).toBeLessThanOrEqual(ZALO_MESSAGE_LIMIT);
    // Dòng cắt bớt nằm CUỐI DANH SÁCH, ngay trước đường kẻ — không phải cuối
    // tin nhắn, vì dòng tổng mới là thứ kết thúc bản tin.
    expect(digest).toMatch(/… và \d+ tiết nữa\.\n---------\nTổng: 8 tiết$/u);
  });

  it("không thêm dòng cắt bớt khi tin nhắn còn vừa", () => {
    const digest = buildDailyDigest({ date: "2026-09-09", dayLabel: "Thứ Tư", lessons: [lesson()] });
    expect(digest).not.toContain("tiết nữa.");
  });
});

describe("bản tin lịch Mầm non", () => {
  it("có bộ dựng riêng, không dùng mô hình tiết học của khối phổ thông", () => {
    const build = (domain as Record<string, unknown>).buildPreschoolDailyDigest;
    expect(typeof build).toBe("function");
  });
  it("gộp sự kiện và giáo án theo giờ, với tổng riêng từng loại", () => {
    const digest = domain.buildPreschoolDailyDigest({
      date: "2026-09-09", dayLabel: "Thứ Tư",
      items: [
        { kind: "event", title: "Sinh nhật bé Na", startTime: "15:00", endTime: "15:30", label: "Sinh nhật", location: "Tại lớp" },
        { kind: "plan", title: "Bé khám phá lá cây", startTime: "09:00", endTime: null, label: "Giáo án", location: null },
      ],
    });
    expect(digest).toBe("🌈 Lịch Mầm non hôm nay — Thứ Tư, 09/09/2026\n\n📘 09:00 · Bé khám phá lá cây\nGiáo án\n\n🎈 15:00–15:30 · Sinh nhật bé Na\nSinh nhật · Tại lớp\n---------\nTổng: 1 sự kiện · 1 giáo án");
    expect(digest).not.toContain("Tiết");
  });
  it("im lặng ngày trống để không làm phiền giáo viên", () => {
    expect(domain.buildPreschoolDailyDigest({ date: "2026-09-13", dayLabel: "Chủ Nhật", items: [] })).toBeNull();
  });
});

describe("đồng hồ Việt Nam (UTC+7 cố định)", () => {
  it("đổi mốc UTC sang ngày và giờ Việt Nam", () => {
    // 23:30 UTC ngày 08 là 06:30 sáng ngày 09 ở Việt Nam — đúng chỗ mà
    // new Date().getDate() trên máy chủ chạy UTC sẽ trả về ngày hôm trước.
    const now = new Date("2026-09-08T23:30:00.000Z");
    expect(vietnamDateOf(now)).toBe("2026-09-09");
    expect(vietnamTimeOf(now)).toBe("06:30");
  });

  it("giữ nguyên ngày khi mốc UTC nằm giữa ngày", () => {
    const now = new Date("2026-09-09T03:05:00.000Z");
    expect(vietnamDateOf(now)).toBe("2026-09-09");
    expect(vietnamTimeOf(now)).toBe("10:05");
  });

  it("gọi tên thứ trong tuần bằng tiếng Việt", () => {
    expect(vietnameseDayLabel("2026-09-07")).toBe("Thứ Hai");
    expect(vietnameseDayLabel("2026-09-09")).toBe("Thứ Tư");
    expect(vietnameseDayLabel("2026-09-12")).toBe("Thứ Bảy");
    expect(vietnameseDayLabel("2026-09-13")).toBe("Chủ Nhật");
  });
});
