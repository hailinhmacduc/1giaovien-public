import { describe, expect, it } from "vitest";
import { printableFileName, renderPrintableDoc, type Printable } from "../lib/homeroom/printables.js";

const printable: Printable = {
  sheet: "danh-sach",
  header: {
    schoolName: "THCS Nguyễn Trãi",
    teacherName: "Trần Thị Hoa",
    className: "8A3",
    schoolYear: "2026-2027",
    title: "DANH SÁCH HỌC SINH",
    subtitle: null,
  },
  table: {
    columns: ["TT", "Họ và tên", "Ghi chú"],
    leftAlignedColumns: [1, 2],
    rows: [["1", "Phạm Quang Vinh", '<script>alert("x")</script> & con'], ["2", "Đỗ Thanh Tùng", ""]],
  },
};

describe("bản in sổ chủ nhiệm", () => {
  it("giữ nguyên dấu tiếng Việt và khai báo utf-8 để Word không vỡ font", () => {
    const doc = renderPrintableDoc(printable);
    expect(doc).toContain('<meta charset="utf-8">');
    expect(doc).toContain("Phạm Quang Vinh");
    expect(doc).toContain("THCS Nguyễn Trãi");
  });

  it("escape nội dung do người dùng nhập, không để chèn thẻ vào file .doc", () => {
    const doc = renderPrintableDoc(printable);
    expect(doc).not.toContain("<script>");
    expect(doc).toContain("&lt;script&gt;");
    expect(doc).toContain("&amp; con");
  });

  it("canh trái đúng các cột chữ, canh giữa phần còn lại", () => {
    const doc = renderPrintableDoc(printable);
    expect(doc).toContain('<td align="center">1</td>');
    expect(doc).toContain("<td>Phạm Quang Vinh</td>");
  });

  it("tên file bỏ dấu để không vỡ trên Windows cũ", () => {
    expect(printableFileName(printable)).toBe("danh-sach-lop_8A3_2026-2027.doc");
    expect(printableFileName({ ...printable, sheet: "xep-loai", header: { ...printable.header, className: "8A3 Đội tuyển" } }))
      .toBe("xep-loai_8A3-Doi-tuyen_2026-2027.doc");
  });
});
