import * as XLSX from "xlsx";
import {
  TIMETABLE_DAY_LABELS, TIMETABLE_KIND_LABELS, TIMETABLE_KIND_ORDER,
  type ImportRawRow, type TimetablePeriod,
} from "@soanday/domain";

export type ImportWorkbookErrorCode = "unreadable_file" | "empty_workbook" | "missing_columns" | "too_many_rows";

/** A file-shaped failure, distinct from a row-shaped one — a bad file has no plan at all. */
export class ImportWorkbookError extends Error {
  readonly code: ImportWorkbookErrorCode;
  constructor(code: ImportWorkbookErrorCode) {
    super(code);
    this.name = "ImportWorkbookError";
    this.code = code;
  }
}

/** Column headings the teacher sees, in the order the template writes them. */
export const IMPORT_COLUMN_HEADINGS = [
  "Thứ", "Tiết", "Loại", "Tên tiết", "Môn", "Lớp", "Phòng", "Ghi chú",
] as const;

/** Một sheet nhiều hơn chừng này dòng gần như chắc chắn là file sai, không phải TKB một tuần. */
export const IMPORT_MAX_ROWS = 500;

type ImportField = Exclude<keyof ImportRawRow, "rowNumber">;

/** Heading (lower-cased, whitespace-collapsed) → the `ImportRawRow` field it fills. */
const FIELD_BY_HEADING: Record<string, ImportField> = {
  "thứ": "day",
  "tiết": "period",
  "loại": "kind",
  "tên tiết": "title",
  "môn": "subjectLabel",
  "lớp": "classLabel",
  "phòng": "room",
  "ghi chú": "note",
};

/** Without these three a row cannot say when it happens or what it is. */
const REQUIRED_FIELDS: ImportField[] = ["day", "period", "title"];

function normalizeHeading(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * A cell as text. `w` is the formatted string `XLSX.read` fills in for us;
 * the `String(v)` fallback is what turns a numeric period cell into `"1"`
 * rather than the number `1`, which is the whole reason the domain layer
 * only ever sees strings.
 */
function cellText(sheet: XLSX.WorkSheet, rowIndex: number, columnIndex: number): string {
  const cell = sheet[XLSX.utils.encode_cell({ r: rowIndex, c: columnIndex })] as XLSX.CellObject | undefined;
  if (!cell) return "";
  if (typeof cell.w === "string") return cell.w;
  if (cell.v === undefined || cell.v === null) return "";
  return String(cell.v);
}

/**
 * Reads the first sheet of an uploaded `.xlsx` into raw string rows.
 *
 * Deliberately holds **no business rule**: it does not decide what a valid
 * day or period is, only which cell text belongs to which column. Every
 * judgement lives in `planTimetableImport` so the preview and the commit
 * cannot drift apart.
 */
export function readImportWorkbook(bytes: ArrayBuffer): ImportRawRow[] {
  let book: XLSX.WorkBook;
  try {
    book = XLSX.read(bytes, { type: "array" });
  } catch {
    throw new ImportWorkbookError("unreadable_file");
  }

  const sheetName = book.SheetNames[0];
  const sheet = sheetName ? book.Sheets[sheetName] : undefined;
  if (!sheet || !sheet["!ref"]) throw new ImportWorkbookError("empty_workbook");

  const range = XLSX.utils.decode_range(sheet["!ref"]);
  const headerRow = range.s.r;

  // Tiêu đề nhận theo TÊN chứ không theo vị trí: giáo viên xoá bớt hoặc đổi
  // thứ tự cột thì file vẫn đọc được.
  const columnByField = new Map<ImportField, number>();
  for (let column = range.s.c; column <= range.e.c; column += 1) {
    const field = FIELD_BY_HEADING[normalizeHeading(cellText(sheet, headerRow, column))];
    if (field && !columnByField.has(field)) columnByField.set(field, column);
  }
  if (REQUIRED_FIELDS.some((field) => !columnByField.has(field))) {
    throw new ImportWorkbookError("missing_columns");
  }

  const read = (rowIndex: number, field: ImportField): string => {
    const column = columnByField.get(field);
    return column === undefined ? "" : cellText(sheet, rowIndex, column);
  };

  const rows: ImportRawRow[] = [];
  for (let rowIndex = headerRow + 1; rowIndex <= range.e.r; rowIndex += 1) {
    const row: ImportRawRow = {
      // `rowIndex` is 0-based; teachers count from 1 and see the header as row 1.
      rowNumber: rowIndex + 1,
      day: read(rowIndex, "day"),
      period: read(rowIndex, "period"),
      kind: read(rowIndex, "kind"),
      title: read(rowIndex, "title"),
      subjectLabel: read(rowIndex, "subjectLabel"),
      classLabel: read(rowIndex, "classLabel"),
      room: read(rowIndex, "room"),
      note: read(rowIndex, "note"),
    };
    // Dòng trống hoàn toàn bị bỏ ngay ở đây — một sheet Excel thường mang theo
    // hàng chục dòng trống ở cuối vùng dữ liệu, và gửi chúng qua mạng tới bước
    // ghi thì vô nghĩa. Số dòng của các dòng còn lại vẫn là số dòng thật.
    const blank = ([
      row.day, row.period, row.kind, row.title,
      row.subjectLabel, row.classLabel, row.room, row.note,
    ]).every((value) => value.trim().length === 0);
    if (blank) continue;
    rows.push(row);
    if (rows.length > IMPORT_MAX_ROWS) throw new ImportWorkbookError("too_many_rows");
  }

  return rows;
}

/** Column widths so the template opens readable instead of as eight narrow slivers. */
const TEMPLATE_COLUMN_WIDTHS = [10, 10, 20, 28, 16, 12, 12, 30].map((width) => ({ wch: width }));

/**
 * The blank workbook a teacher downloads, fills in, and uploads back.
 *
 * The example rows use the teacher's OWN period labels rather than a fixed
 * "Tiết 1", because a teacher who renamed their periods would otherwise be
 * handed a template whose every example row fails to import.
 */
export function buildImportTemplate(periods: TimetablePeriod[]): Uint8Array {
  const periodLabel = (index: number): string => periods[index]?.label ?? periods[0]?.label ?? "Tiết 1";

  const dataRows: string[][] = [
    [...IMPORT_COLUMN_HEADINGS],
    ["Thứ Hai", periodLabel(0), "Tiết dạy", "Toán", "Toán", "6A1", "P.101", ""],
    ["Thứ Hai", periodLabel(1), "", "Ngữ văn", "Ngữ văn", "6A2", "P.102", "Mang theo sách bài tập"],
    ["Thứ Ba", periodLabel(2), "Sinh hoạt lớp", "Sinh hoạt lớp 6A1", "", "6A1", "P.101", ""],
  ];
  const dataSheet = XLSX.utils.aoa_to_sheet(dataRows);
  dataSheet["!cols"] = TEMPLATE_COLUMN_WIDTHS;

  const guideRows: string[][] = [
    ["Hướng dẫn nhập thời khoá biểu"],
    [],
    ["Mỗi dòng là một ô trong tuần. Khi nhập, mỗi dòng sẽ lặp lại hằng tuần suốt học kỳ bạn chọn."],
    ["Chỉ cần điền ba cột bắt buộc: Thứ, Tiết, Tên tiết. Các cột còn lại có thể để trống."],
    [],
    ["Cột Thứ — nhận nhãn hoặc số:"],
    [TIMETABLE_DAY_LABELS.join(", ")],
    ["hoặc CN, hoặc các số 2, 3, 4, 5, 6, 7, 8 (2 là Thứ Hai, 8 là Chủ Nhật)."],
    [],
    ["Cột Tiết — nhận nhãn hoặc số thứ tự tiết của bạn:"],
    [periods.map((period) => period.label).join(", ")],
    [],
    ["Cột Loại — để trống thì hiểu là Tiết dạy. Các giá trị nhận được:"],
    [TIMETABLE_KIND_ORDER.map((kind) => TIMETABLE_KIND_LABELS[kind]).join(", ")],
    [],
    ["Dòng nào sai sẽ được báo riêng và bỏ qua; các dòng còn lại vẫn nhập được bình thường."],
  ];
  const guideSheet = XLSX.utils.aoa_to_sheet(guideRows);
  guideSheet["!cols"] = [{ wch: 96 }];

  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, dataSheet, "Thời khoá biểu");
  XLSX.utils.book_append_sheet(book, guideSheet, "Hướng dẫn");
  // `type: "array"` hands back an ArrayBuffer; callers (and `Buffer.from`) want bytes.
  return new Uint8Array(XLSX.write(book, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
}
