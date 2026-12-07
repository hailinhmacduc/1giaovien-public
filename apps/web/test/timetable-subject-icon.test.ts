import { describe, expect, it } from "vitest";
import { resolveEntryIcon } from "../components/timetable/subject-icon.js";
import {
  Atom, Award, BookOpen, Calculator, ClipboardList, History, Flag, FlaskConical,
  Globe, Laptop, MusicNotes, Palette, Scales, SoccerBall, Translate, Users,
} from "../components/ui/icons.js";

const lesson = (subjectLabel: string | null, title = "Tiết học") =>
  resolveEntryIcon({ kind: "lesson", subjectLabel, title });

describe("resolveEntryIcon", () => {
  it("chọn icon theo môn, không phải theo loại tiết", () => {
    expect(lesson("Toán")).toBe(Calculator);
    expect(lesson("Hoá")).toBe(FlaskConical);
    expect(lesson("Vật lý")).toBe(Atom);
    expect(lesson("Lịch sử")).toBe(History);
    expect(lesson("Địa lý")).toBe(Globe);
    expect(lesson("Ngữ văn")).toBe(BookOpen);
    expect(lesson("Tiếng Anh")).toBe(Translate);
    expect(lesson("Thể dục")).toBe(SoccerBall);
    expect(lesson("Âm nhạc")).toBe(MusicNotes);
    expect(lesson("Mĩ thuật")).toBe(Palette);
    expect(lesson("Tin học")).toBe(Laptop);
    expect(lesson("GDCD")).toBe(Scales);
  });

  it("không phân biệt hoa thường, dấu, hay chữ thêm phía sau", () => {
    // Ô "Môn" là ô gõ tự do nên cùng một môn có rất nhiều cách viết.
    expect(lesson("hoá")).toBe(FlaskConical);
    expect(lesson("HÓA HỌC")).toBe(FlaskConical);
    expect(lesson("Hoá 9")).toBe(FlaskConical);
    expect(lesson("  Toán nâng cao  ")).toBe(Calculator);
  });

  it("Địa lý KHÔNG nhận icon của Vật lý", () => {
    // Đây là lý do thứ tự luật quan trọng: "ly" nằm trong "dia ly". Nếu luật
    // Vật lý đứng trước, mọi tiết Địa lý sẽ mang icon nguyên tử.
    expect(lesson("Địa lý")).toBe(Globe);
    expect(lesson("Địa lí")).toBe(Globe);
    expect(lesson("Địa")).toBe(Globe);
    expect(lesson("Vật lý")).toBe(Atom);
  });

  it("dùng tiêu đề khi ô môn bỏ trống", () => {
    // Rất nhiều giáo viên gõ thẳng tên môn vào ô tiêu đề và bỏ trống ô môn.
    expect(lesson(null, "Hoá")).toBe(FlaskConical);
    expect(lesson("", "Toán")).toBe(Calculator);
  });

  it("không nhận ra môn thì về icon mặc định của tiết dạy", () => {
    expect(lesson("Hoạt động trải nghiệm")).toBe(BookOpen);
    expect(lesson(null, "")).toBe(BookOpen);
  });

  it("loại tiết KHÔNG phải giờ dạy môn thì icon theo loại, kể cả khi biết môn", () => {
    // Liếc qua lưới, thứ cần biết là "tiết này là kiểm tra", chứ không phải
    // "kiểm tra môn Hoá" — nên loại tiết thắng môn ở đây.
    expect(resolveEntryIcon({ kind: "exam", subjectLabel: "Hoá", title: "Kiểm tra 15 phút" }))
      .toBe(ClipboardList);
    expect(resolveEntryIcon({ kind: "homeroom", subjectLabel: "Toán", title: "Sinh hoạt lớp" }))
      .toBe(Flag);
    expect(resolveEntryIcon({ kind: "tutoring", subjectLabel: "Toán", title: "Phụ đạo" }))
      .toBe(Award);
    expect(resolveEntryIcon({ kind: "other", subjectLabel: "Toán", title: "Họp tổ" }))
      .toBe(Users);
  });
});
