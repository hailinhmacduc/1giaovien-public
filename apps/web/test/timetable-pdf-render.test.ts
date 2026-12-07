import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import type { TimetablePeriod, TimetableTerm, WeekCell, WeekGrid } from "@soanday/domain";
import { buildWeekPdfContent } from "../lib/timetable/pdf-content.js";
import { renderWeekPdf, type WeekPdfFontBytes } from "../lib/timetable/pdf-render.js";

const FONTS_DIR = fileURLToPath(new URL("../assets/fonts/", import.meta.url));
const FONTS: WeekPdfFontBytes = {
  regular: readFileSync(path.join(FONTS_DIR, "BeVietnamPro-Regular.ttf")),
  bold: readFileSync(path.join(FONTS_DIR, "BeVietnamPro-Bold.ttf")),
};

const TERM: TimetableTerm = {
  id: "t1", name: "Học kỳ 1", schoolYear: "2026-2027",
  startDate: "2026-08-31", endDate: "2027-01-15", isCurrent: true,
};

const ONE_PERIOD: TimetablePeriod[] = [
  { id: "p1", position: 1, session: "morning", label: "Tiết 1", startTime: "07:00", endTime: "07:45" },
];

function grid(cells: WeekCell[]): WeekGrid {
  return {
    weekStart: "2026-09-07",
    weekNumber: 37,
    days: ["2026-09-07", "2026-09-08", "2026-09-09", "2026-09-10", "2026-09-11", "2026-09-12", "2026-09-13"],
    cells,
    summary: { totalPeriods: cells.length, classCount: 0, subjectCount: 0, averagePerTeachingDay: 0 },
  };
}

function cell(overrides: Partial<WeekCell> = {}): WeekCell {
  return {
    entryId: "e1", occursOn: "2026-09-07", renderedOn: "2026-09-07", dayOfWeek: 2, periodId: "p1", periodSpan: 1,
    kind: "lesson", title: "Toán", subjectId: null, subjectLabel: "Toán",
    classLabel: "6A1", room: "Phòng 101", note: null,
    overrideId: null, overrideAction: null, recurring: false,
    ...overrides,
  };
}

describe("renderWeekPdf", () => {
  it("produces exactly one page for an empty week rather than throwing", async () => {
    const content = buildWeekPdfContent({ term: TERM, periods: ONE_PERIOD, grid: grid([]) });
    const bytes = await renderWeekPdf(content, FONTS);
    const loaded = await PDFDocument.load(bytes);
    expect(loaded.getPageCount()).toBe(1);
  });

  // The failure this test exists to catch: pdf-lib's built-in StandardFonts
  // (Helvetica etc.) are WinAnsi-encoded and throw — or emit garbage — on
  // Vietnamese diacritics. A fontkit-embedded TrueType font must not.
  it("embeds text with Vietnamese diacritics — including the awkward ữ ệ ổ ạ Đ — without throwing", async () => {
    const diacriticCell = cell({
      title: "Kiểm tra 15 phút — Vật lí, ữ ệ ổ ạ Đ",
      classLabel: "6A1", room: "Phòng học 305",
    });
    const content = buildWeekPdfContent({ term: TERM, periods: ONE_PERIOD, grid: grid([diacriticCell]) });

    await expect(renderWeekPdf(content, FONTS)).resolves.toBeInstanceOf(Uint8Array);

    const bytes = await renderWeekPdf(content, FONTS);
    const loaded = await PDFDocument.load(bytes);
    expect(loaded.getPageCount()).toBe(1);
  });

  it("stays on one page even for a very full week with long titles in every slot", async () => {
    const periods: TimetablePeriod[] = Array.from({ length: 12 }, (_, index) => ({
      id: `p${index + 1}`,
      position: index + 1,
      // Năm tiết đầu là sáng, còn lại chiều — dựng đúng hình dạng một ngày thật
      // để phép kiểm "vẫn gói gọn một trang" không dễ hơn thực tế.
      session: index < 5 ? "morning" : "afternoon",
      label: `Tiết ${(index < 5 ? index : index - 5) + 1}`,
      startTime: `0${7 + index}:00`.slice(-5),
      endTime: `0${8 + index}:00`.slice(-5),
    }));
    const cells: WeekCell[] = [];
    for (const period of periods) {
      for (let dayOfWeek = 2; dayOfWeek <= 8; dayOfWeek += 1) {
        // Ngày hiển thị phải khớp thứ: lưới PDF xếp cột theo renderedOn.
        const date = `2026-09-${String(5 + dayOfWeek).padStart(2, "0")}`;
        cells.push(cell({
          entryId: `${period.id}-${dayOfWeek}`,
          periodId: period.id,
          occursOn: date, renderedOn: date,
          dayOfWeek,
          title: "Ngữ văn — Ôn tập giữa học kỳ, chủ đề Truyện Kiều và văn học trung đại Việt Nam",
          classLabel: "9A2", room: "Phòng học 305",
        }));
      }
    }
    const content = buildWeekPdfContent({ term: TERM, periods, grid: grid(cells) });
    const bytes = await renderWeekPdf(content, FONTS);
    const loaded = await PDFDocument.load(bytes);
    expect(loaded.getPageCount()).toBe(1);
  });
  /**
   * Mỗi buổi được chèn thêm một dải tên buổi, nên chiều cao hàng tiết không
   * còn là "chiều cao thân lưới ÷ số tiết" nữa. Phép tính sai ở đây sẽ đẩy
   * hàng cuối tụt khỏi trang hoặc sinh ra trang thứ hai — vẫn phải đúng MỘT trang.
   */
  it("vẫn gói một tuần hai buổi vào đúng một trang", async () => {
    const twoSessions: TimetablePeriod[] = [
      { id: "m1", position: 1, session: "morning", label: "Tiết 1", startTime: "07:00", endTime: "07:45" },
      { id: "m2", position: 2, session: "morning", label: "Tiết 2", startTime: "07:50", endTime: "08:35" },
      { id: "a1", position: 3, session: "afternoon", label: "Tiết 1", startTime: "13:30", endTime: "14:15" },
      { id: "a2", position: 4, session: "afternoon", label: "Tiết 2", startTime: "14:20", endTime: "15:05" },
    ];
    const content = buildWeekPdfContent({
      term: TERM,
      periods: twoSessions,
      grid: grid([
        cell({ periodId: "m1" }),
        cell({ entryId: "e2", periodId: "a2", kind: "tutoring", title: "Phụ đạo Ngữ văn" }),
      ]),
    });

    const loaded = await PDFDocument.load(await renderWeekPdf(content, FONTS));
    expect(loaded.getPageCount()).toBe(1);
  });

  it("vẽ được tiết đôi chồng lấn một tiết đơn mà vẫn đúng một trang", async () => {
    const periods: TimetablePeriod[] = [
      { id: "m1", position: 1, session: "morning", label: "Tiết 1", startTime: "07:00", endTime: "07:45" },
      { id: "m2", position: 2, session: "morning", label: "Tiết 2", startTime: "07:50", endTime: "08:35" },
      { id: "m3", position: 3, session: "morning", label: "Tiết 3", startTime: "08:50", endTime: "09:35" },
    ];
    const content = buildWeekPdfContent({
      term: TERM, periods,
      grid: grid([
        cell({ periodId: "m1", periodSpan: 2, title: "Ngữ văn" }),
        cell({ entryId: "e2", periodId: "m2", title: "Họp tổ" }),
      ]),
    });
    expect(content.rows.map((row) => row.rowSpans[0])).toEqual([2, 0, 1]);

    const loaded = await PDFDocument.load(await renderWeekPdf(content, FONTS));
    expect(loaded.getPageCount()).toBe(1);
  });
});
