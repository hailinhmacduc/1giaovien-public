import { describe, expect, it } from "vitest";
import { compareVietnameseStudentName } from "../src/homeroom/student-name.js";

describe("compareVietnameseStudentName", () => {
  it("sắp theo tên trước, không phải theo họ", () => {
    const names = ["Trần Quốc Bảo", "Nguyễn Thị Vân Anh", "Lê Gia Bảo", "Phạm Thị Ngọc Bích"];
    expect([...names].sort((a, b) => compareVietnameseStudentName(a, b))).toEqual([
      "Nguyễn Thị Vân Anh",
      "Lê Gia Bảo",
      "Trần Quốc Bảo",
      "Phạm Thị Ngọc Bích",
    ]);
  });

  it("trùng tên thì xếp theo tên đệm rồi đến họ", () => {
    expect(compareVietnameseStudentName("Lê Gia Bảo", "Trần Quốc Bảo")).toBeLessThan(0);
    expect(compareVietnameseStudentName("Nguyễn Văn An", "Trần Văn An")).toBeLessThan(0);
  });

  it("trùng hoàn toàn thì dùng mã học sinh để ổn định thứ tự", () => {
    expect(compareVietnameseStudentName("Nguyễn Văn An", "Nguyễn Văn An", "8A3-02", "8A3-01")).toBeGreaterThan(0);
    expect(compareVietnameseStudentName("Nguyễn Văn An", "Nguyễn Văn An", "8A3-01", "8A3-01")).toBe(0);
  });

  it("chịu được khoảng trắng thừa và tên một chữ", () => {
    expect(compareVietnameseStudentName("  Lê   Gia Bảo ", "Lê Gia Bảo")).toBe(0);
    expect(compareVietnameseStudentName("An", "Nguyễn Văn An")).toBeLessThan(0);
  });
});
