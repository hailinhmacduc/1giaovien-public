import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import type { TimetablePeriod } from "@soanday/domain";
import {
  buildImportTemplate, ImportWorkbookError, readImportWorkbook,
} from "../lib/timetable/import-workbook.js";

const PERIODS: TimetablePeriod[] = [
  { id: "p1", position: 1, session: "morning", label: "Tiết 1", startTime: "07:00", endTime: "07:45" },
  { id: "p2", position: 2, session: "morning", label: "Tiết 2", startTime: "07:50", endTime: "08:35" },
  { id: "p3", position: 3, session: "morning", label: "Tiết 3", startTime: "08:50", endTime: "09:35" },
];

/** The reader's boundary is an ArrayBuffer, exactly as `File.arrayBuffer()` hands it over. */
function asArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  return copy;
}

/** `XLSX.write(..., { type: "array" })` returns an ArrayBuffer, not a Uint8Array. */
function writtenBytes(book: XLSX.WorkBook): Uint8Array {
  return new Uint8Array(XLSX.write(book, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
}

/** Builds a one-sheet .xlsx from an array of arrays, the way a teacher's own file arrives. */
function sheetOf(rows: unknown[][]): ArrayBuffer {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), "Thời khoá biểu");
  return asArrayBuffer(writtenBytes(book));
}

function row(rows: ReturnType<typeof readImportWorkbook>, index: number) {
  const found = rows[index];
  if (!found) throw new Error(`expected a row at index ${index}, saw ${rows.length}`);
  return found;
}

describe("buildImportTemplate", () => {
  it("produces a template its own reader can read back", () => {
    const rows = readImportWorkbook(asArrayBuffer(buildImportTemplate(PERIODS)));

    expect(rows.length).toBeGreaterThanOrEqual(3);
    expect(row(rows, 0).rowNumber).toBe(2);
    // Ví dụ dùng đúng nhãn tiết thật của giáo viên, không phải nhãn bịa sẵn.
    expect(row(rows, 0).period).toBe("Tiết 1");
  });

  it("writes all eight columns and a second guidance sheet", () => {
    const book = XLSX.read(buildImportTemplate(PERIODS), { type: "array", cellStyles: true });
    expect(book.SheetNames).toEqual(["Thời khoá biểu", "Hướng dẫn"]);

    const sheet = book.Sheets["Thời khoá biểu"];
    if (!sheet) throw new Error("template is missing its data sheet");
    const grid = XLSX.utils.sheet_to_json<string[]>(sheet, { header: 1, raw: false, defval: "" });
    expect(grid[0]).toEqual(["Thứ", "Tiết", "Loại", "Tên tiết", "Môn", "Lớp", "Phòng", "Ghi chú"]);
    expect(sheet["!cols"]).toBeTruthy();
  });

  it("spells out the valid values and the repeat-every-week rule on the guidance sheet", () => {
    const book = XLSX.read(buildImportTemplate(PERIODS), { type: "array" });
    const sheet = book.Sheets["Hướng dẫn"];
    if (!sheet) throw new Error("template is missing its guidance sheet");
    const text = XLSX.utils.sheet_to_csv(sheet);

    expect(text).toContain("Thứ Hai");
    expect(text).toContain("Thứ Bảy");
    expect(text).toContain("Chủ Nhật");
    expect(text).toContain("Tiết 3");
    expect(text).toContain("Kiểm tra / Đánh giá");
    expect(text).toContain("hằng tuần");
  });
});

describe("readImportWorkbook", () => {
  it("matches headers by name, so a reordered or partly deleted sheet still reads correctly", () => {
    const rows = readImportWorkbook(sheetOf([
      ["Ghi chú", "Tên tiết", "Tiết", "Thứ"],
      ["Mang thước", "Toán", "Tiết 1", "Thứ Hai"],
    ]));

    expect(rows).toHaveLength(1);
    expect(row(rows, 0)).toEqual({
      rowNumber: 2, day: "Thứ Hai", period: "Tiết 1", kind: "", title: "Toán",
      subjectLabel: "", classLabel: "", room: "", note: "Mang thước",
    });
  });

  it("ignores header case and stray spaces", () => {
    const rows = readImportWorkbook(sheetOf([
      [" THỨ ", "tiết", "Tên Tiết "],
      ["2", "1", "Toán"],
    ]));
    expect(row(rows, 0).day).toBe("2");
  });

  it("refuses a sheet missing a required column", () => {
    for (const header of [
      ["Tiết", "Tên tiết"],
      ["Thứ", "Tên tiết"],
      ["Thứ", "Tiết"],
    ]) {
      let caught: unknown;
      try { readImportWorkbook(sheetOf([header, ["a", "b"]])); } catch (error) { caught = error; }
      expect(caught).toBeInstanceOf(ImportWorkbookError);
      expect((caught as ImportWorkbookError).code).toBe("missing_columns");
    }
  });

  it("reads a numeric period cell as the string \"1\", not the number 1", () => {
    const rows = readImportWorkbook(sheetOf([
      ["Thứ", "Tiết", "Tên tiết"],
      [2, 1, "Toán"],
    ]));
    expect(row(rows, 0).period).toBe("1");
    expect(row(rows, 0).day).toBe("2");
  });

  it("numbers rows by their real position in the sheet, even across a blank row", () => {
    const rows = readImportWorkbook(sheetOf([
      ["Thứ", "Tiết", "Tên tiết"],
      ["2", "1", "Toán"],
      [],
      ["3", "1", "Văn"],
    ]));
    // Dòng trống bị bỏ, nhưng dòng "Văn" vẫn phải mang đúng số 4 để mọi thông
    // báo lỗi trỏ về đúng dòng giáo viên nhìn thấy trong Excel.
    expect(rows.map((entry) => entry.rowNumber)).toEqual([2, 4]);
    expect(row(rows, 1).title).toBe("Văn");
  });

  it("refuses a sheet with more than 500 data rows", () => {
    const data: unknown[][] = [["Thứ", "Tiết", "Tên tiết"]];
    for (let index = 0; index < 501; index += 1) data.push(["2", "1", `Tiết ${index}`]);

    let caught: unknown;
    try { readImportWorkbook(sheetOf(data)); } catch (error) { caught = error; }
    expect(caught).toBeInstanceOf(ImportWorkbookError);
    expect((caught as ImportWorkbookError).code).toBe("too_many_rows");
  });

  it("accepts a sheet sitting exactly on the 500-row limit", () => {
    const data: unknown[][] = [["Thứ", "Tiết", "Tên tiết"]];
    for (let index = 0; index < 500; index += 1) data.push(["2", "1", `Tiết ${index}`]);
    expect(readImportWorkbook(sheetOf(data))).toHaveLength(500);
  });

  it("refuses a truncated .xlsx rather than surfacing the zip library's own error", () => {
    // Đầu file .xlsx là một kho ZIP; cắt cụt nó là cách một file hỏng thật
    // trông ra sao. (Rác không-phải-ZIP thì SheetJS đọc như CSV một ô, và
    // dòng đó sẽ rơi vào nhánh thiếu cột bên dưới.)
    const truncatedZip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]);
    let caught: unknown;
    try { readImportWorkbook(asArrayBuffer(truncatedZip)); } catch (error) { caught = error; }
    expect(caught).toBeInstanceOf(ImportWorkbookError);
    expect((caught as ImportWorkbookError).code).toBe("unreadable_file");
  });
});
