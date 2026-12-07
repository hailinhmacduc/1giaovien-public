import { PDFDocument, type PDFFont, type PDFPage, rgb, type RGB } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import {
  TIMETABLE_KIND_ORDER, TIMETABLE_KIND_SHORT_LABELS, TIMETABLE_SESSION_LABELS,
  type TimetableKind, type TimetableSession,
} from "@soanday/domain";
import type { WeekPdfContent, WeekPdfLesson, WeekPdfRow } from "./pdf-content.js";

export interface WeekPdfFontBytes {
  regular: Uint8Array;
  bold: Uint8Array;
}

// A4 landscape, points (1pt = 1/72in). pdf-lib has no PageSizes.A4Landscape,
// so this swaps PageSizes.A4's own two numbers by hand.
const PAGE_WIDTH = 841.89;
const PAGE_HEIGHT = 595.28;
const MARGIN = 28;
const TIME_COLUMN_WIDTH = 76;
const HEADER_ROW_HEIGHT = 28;
const HEADING_HEIGHT = 56;
const FOOTER_HEIGHT = 16;
/** Dải tên buổi ("BUỔI SÁNG") chen giữa các hàng tiết. */
const SESSION_BAND_HEIGHT = 14;
const CELL_INSET = 1.6;
const CELL_PADDING_X = 4;
const CELL_PADDING_Y = 3;
const ACCENT_BAR_WIDTH = 2.4;
const LINE_HEIGHT_FACTOR = 1.22;
// Largest-first: renderWeekPdf picks the first size whose wrapped text fits
// every row's height — "shrink the type rather than truncate a lesson."
const CANDIDATE_FONT_SIZES = [9, 8, 7, 6, 5.4, 4.8];

const INK = rgb(0.09, 0.11, 0.15);
const MUTED = rgb(0.42, 0.46, 0.52);
const GRID_LINE = rgb(0.78, 0.8, 0.84);
const HEADER_FILL = rgb(0.93, 0.95, 0.98);
const BAND_FILL = rgb(0.96, 0.97, 0.98);
const TIME_COLUMN_FILL = rgb(0.975, 0.98, 0.99);

interface KindColours {
  /** Nền ô — bản nhạt, để chữ vẫn đọc được. */
  fill: RGB;
  /** Viền ô và vạch màu bên trái; cũng là màu chấm trong bảng chú thích. */
  accent: RGB;
  /** Màu tiêu đề tiết. */
  title: RGB;
}

/**
 * Cùng bộ màu với lưới trên màn hình (`apps/web/components/timetable/kind-styles.ts`),
 * viết lại dưới dạng RGB vì pdf-lib không biết Tailwind. Giữ đúng ba sắc độ
 * 100/500/900 của bảng màu để tờ in ra và màn hình là một thứ.
 */
const KIND_COLOURS: Record<TimetableKind, KindColours> = {
  lesson: { fill: rgb(0.878, 0.949, 0.996), accent: rgb(0.055, 0.647, 0.914), title: rgb(0.047, 0.29, 0.431) },
  other: { fill: rgb(0.996, 0.953, 0.78), accent: rgb(0.961, 0.62, 0.043), title: rgb(0.471, 0.208, 0.059) },
  homeroom: { fill: rgb(1, 0.894, 0.898), accent: rgb(0.957, 0.247, 0.369), title: rgb(0.533, 0.075, 0.216) },
  exam: { fill: rgb(1, 0.929, 0.835), accent: rgb(0.976, 0.451, 0.086), title: rgb(0.486, 0.176, 0.071) },
  tutoring: { fill: rgb(0.929, 0.914, 0.996), accent: rgb(0.545, 0.361, 0.965), title: rgb(0.298, 0.114, 0.584) },
  review: { fill: rgb(0.82, 0.98, 0.898), accent: rgb(0.063, 0.725, 0.506), title: rgb(0.024, 0.306, 0.231) },
};

/** Một dải trong thân lưới: hoặc tên buổi, hoặc một hàng tiết. */
type Band =
  | { type: "session"; session: TimetableSession; height: number }
  | { type: "period"; row: WeekPdfRow; height: number };

/**
 * Renders one week's already-shaped `WeekPdfContent` into a single-page A4
 * landscape PDF, embedding `fonts` via fontkit so Vietnamese diacritics draw
 * correctly — pdf-lib's built-in `StandardFonts` are WinAnsi-encoded and
 * throw (or emit garbage) on Vietnamese text, which is exactly what
 * embedding a real TrueType font here avoids.
 *
 * Always exactly one page: rather than overflowing a busy week onto a
 * second page, every period row shares the same fixed height and the font
 * size shrinks — see `pickFontSize` — until the wrapped text fits.
 * Word-wrapping (see `wrapText`) means a lesson's text is never truncated;
 * at the smallest candidate size a very long title can still spill slightly
 * past its row's band rather than being cut off, which is the deliberate
 * trade-off this scheme makes.
 */
export async function renderWeekPdf(content: WeekPdfContent, fonts: WeekPdfFontBytes): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.registerFontkit(fontkit);
  const regular = await pdfDoc.embedFont(fonts.regular, { subset: true });
  const bold = await pdfDoc.embedFont(fonts.bold, { subset: true });

  const page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);

  drawHeading(page, content, bold, regular);
  drawGrid(page, content, regular, bold);
  drawFooter(page, regular);

  return pdfDoc.save();
}

function drawHeading(page: PDFPage, content: WeekPdfContent, bold: PDFFont, regular: PDFFont): void {
  const top = PAGE_HEIGHT - MARGIN;
  page.drawText(content.headingTitle, { x: MARGIN, y: top - 16, size: 15, font: bold, color: INK });
  page.drawText(content.headingSubtitle, { x: MARGIN, y: top - 33, size: 10.5, font: regular, color: MUTED });

  // Bảng chú thích, canh phải trên cùng dải với tiêu đề. Không có nó thì màu ô
  // trên tờ giấy là sáu màu không ai giải thích — mà tờ giấy thì không hỏi lại được.
  const size = 7.5;
  const dot = 4.4;
  const gapAfterDot = 3;
  const gapBetween = 9;
  const widths = TIMETABLE_KIND_ORDER.map(
    (kind) => dot + gapAfterDot + regular.widthOfTextAtSize(TIMETABLE_KIND_SHORT_LABELS[kind], size),
  );
  const totalWidth = widths.reduce((sum, width) => sum + width, 0) + gapBetween * (widths.length - 1);
  let cursorX = PAGE_WIDTH - MARGIN - totalWidth;
  const baseline = top - 14;

  TIMETABLE_KIND_ORDER.forEach((kind, index) => {
    page.drawRectangle({ x: cursorX, y: baseline, width: dot, height: dot, color: KIND_COLOURS[kind].accent });
    page.drawText(TIMETABLE_KIND_SHORT_LABELS[kind], {
      x: cursorX + dot + gapAfterDot, y: baseline - 0.6, size, font: regular, color: MUTED,
    });
    cursorX += (widths[index] ?? 0) + gapBetween;
  });
}

function drawFooter(page: PDFPage, regular: PDFFont): void {
  page.drawText("1giaovien.example", { x: MARGIN, y: MARGIN - 2, size: 7.5, font: regular, color: MUTED });
}

/**
 * Xếp các hàng tiết thành dải, chèn một dải tên buổi trước tiết đầu của mỗi
 * buổi. Số tiết đánh lại từ 1 ở mỗi buổi, nên không có dải này thì cột đầu đọc
 * thành "Tiết 1 … Tiết 5, Tiết 1 …" mà không nói vì sao.
 */
function layoutBands(rows: WeekPdfRow[], bodyHeight: number): Band[] {
  const sessionStarts = rows.filter(
    (row, index) => index === 0 || rows[index - 1]?.period.session !== row.period.session,
  ).length;
  const rowHeight =
    rows.length === 0 ? bodyHeight : (bodyHeight - sessionStarts * SESSION_BAND_HEIGHT) / rows.length;

  const bands: Band[] = [];
  rows.forEach((row, index) => {
    if (index === 0 || rows[index - 1]?.period.session !== row.period.session) {
      bands.push({ type: "session", session: row.period.session, height: SESSION_BAND_HEIGHT });
    }
    bands.push({ type: "period", row, height: rowHeight });
  });
  return bands;
}

function drawGrid(page: PDFPage, content: WeekPdfContent, regular: PDFFont, bold: PDFFont): void {
  const gridLeft = MARGIN;
  const gridRight = PAGE_WIDTH - MARGIN;
  const gridTop = PAGE_HEIGHT - MARGIN - HEADING_HEIGHT;
  const gridBottom = MARGIN + FOOTER_HEIGHT;

  const dayColumnsWidth = gridRight - gridLeft - TIME_COLUMN_WIDTH;
  const dayCount = content.dayLabels.length;
  const dayColumnWidth = dayColumnsWidth / dayCount;
  const bodyTop = gridTop - HEADER_ROW_HEIGHT;
  const bands = layoutBands(content.rows, bodyTop - gridBottom);
  const rowHeight = bands.find((band) => band.type === "period")?.height ?? bodyTop - gridBottom;

  const cellWidth = dayColumnWidth - CELL_INSET * 2 - ACCENT_BAR_WIDTH - CELL_PADDING_X * 2;
  const fontSize = pickFontSize(content, regular, cellWidth, rowHeight - CELL_INSET * 2 - CELL_PADDING_Y * 2);
  const lineHeight = fontSize * LINE_HEIGHT_FACTOR;

  // Nền cột thời gian, kẻ suốt chiều cao thân lưới.
  page.drawRectangle({
    x: gridLeft, y: gridBottom, width: TIME_COLUMN_WIDTH, height: bodyTop - gridBottom, color: TIME_COLUMN_FILL,
  });

  // Dải tên thứ: tên thứ trên, ngày dưới. Bản cũ chỉ có tên thứ, nên một tờ đã
  // in ra không còn cho biết nó là tuần nào.
  page.drawRectangle({
    x: gridLeft, y: bodyTop, width: gridRight - gridLeft, height: HEADER_ROW_HEIGHT, color: HEADER_FILL,
  });
  for (let day = 0; day < dayCount; day += 1) {
    const label = content.dayLabels[day] ?? "";
    const date = content.dayDates[day] ?? "";
    const x = gridLeft + TIME_COLUMN_WIDTH + day * dayColumnWidth;
    const nameWidth = bold.widthOfTextAtSize(label, 9);
    page.drawText(label, {
      x: x + (dayColumnWidth - nameWidth) / 2, y: bodyTop + HEADER_ROW_HEIGHT - 12, size: 9, font: bold, color: INK,
    });
    if (date) {
      const dateWidth = regular.widthOfTextAtSize(date, 7.5);
      page.drawText(date, {
        x: x + (dayColumnWidth - dateWidth) / 2, y: bodyTop + 6, size: 7.5, font: regular, color: MUTED,
      });
    }
  }

  // Kẻ dọc: mép phải cột thời gian, rồi mép trái từng cột ngày.
  for (let day = 0; day < dayCount; day += 1) {
    const x = gridLeft + TIME_COLUMN_WIDTH + day * dayColumnWidth;
    page.drawLine({ start: { x, y: gridTop }, end: { x, y: gridBottom }, thickness: 0.6, color: GRID_LINE });
  }

  // Ô tiết học vẽ SAU mọi đường kẻ hàng: một tiết đôi trải qua hai hàng, và
  // đường kẻ của hàng dưới vẽ sau nó sẽ cắt ngang khối nếu vẽ theo thứ tự.
  const lessonCells: LessonCellInput[] = [];

  let cursorTop = bodyTop;
  for (const band of bands) {
    const bandBottom = cursorTop - band.height;

    if (band.type === "session") {
      page.drawRectangle({
        x: gridLeft, y: bandBottom, width: gridRight - gridLeft, height: band.height, color: BAND_FILL,
      });
      page.drawText(TIMETABLE_SESSION_LABELS[band.session].toUpperCase(), {
        x: gridLeft + CELL_PADDING_X + 2, y: bandBottom + band.height / 2 - 2.6, size: 7.5, font: bold, color: MUTED,
      });
      page.drawLine({
        start: { x: gridLeft, y: cursorTop }, end: { x: gridRight, y: cursorTop }, thickness: 0.6, color: GRID_LINE,
      });
      cursorTop = bandBottom;
      continue;
    }

    page.drawLine({
      start: { x: gridLeft, y: cursorTop }, end: { x: gridRight, y: cursorTop }, thickness: 0.5, color: GRID_LINE,
    });

    const period = band.row.period;
    const rowMid = bandBottom + band.height / 2;
    page.drawText(period.label, {
      x: gridLeft + CELL_PADDING_X + 2, y: rowMid + 2, size: Math.min(fontSize + 0.5, 8.5), font: bold, color: INK,
    });
    page.drawText(`${period.startTime}–${period.endTime}`, {
      x: gridLeft + CELL_PADDING_X + 2, y: rowMid - 7, size: Math.min(fontSize, 7.5), font: regular, color: MUTED,
    });

    band.row.days.forEach((lessons, dayIndex) => {
      const rowSpan = band.row.rowSpans[dayIndex] ?? 1;
      if (lessons.length === 0 || rowSpan === 0) return;
      lessonCells.push({
        lessons,
        x: gridLeft + TIME_COLUMN_WIDTH + dayIndex * dayColumnWidth,
        // Mọi hàng tiết cao bằng nhau và khối không vắt qua dải tên buổi
        // (period-span.ts), nên chiều cao khối là đúng N hàng.
        top: cursorTop, width: dayColumnWidth, height: band.height * rowSpan,
        fontSize, lineHeight, regular, bold, cellWidth,
      });
    });

    cursorTop = bandBottom;
  }

  for (const cell of lessonCells) drawLessonCell(page, cell);

  // Khung ngoài vẽ SAU cùng, để nền ô và dải buổi không đè lên nó.
  page.drawRectangle({
    x: gridLeft, y: gridBottom, width: gridRight - gridLeft, height: gridTop - gridBottom,
    borderColor: GRID_LINE, borderWidth: 0.9,
  });
}

interface LessonCellInput {
  lessons: WeekPdfLesson[];
  x: number;
  top: number;
  width: number;
  height: number;
  fontSize: number;
  lineHeight: number;
  regular: PDFFont;
  bold: PDFFont;
  cellWidth: number;
}

/**
 * Một ô có tiết: nền nhạt theo loại, vạch màu đậm bên trái, rồi chữ.
 *
 * Vạch màu là thứ sống sót cả khi in đen trắng — hai loại tiết vẫn khác nhau ở
 * độ đậm của vạch, trong khi hai nền nhạt in đen trắng thì gần như một.
 */
function drawLessonCell(page: PDFPage, input: LessonCellInput): void {
  const { lessons, x, top, width, height, fontSize, lineHeight, regular, bold, cellWidth } = input;
  const first = lessons[0];
  if (!first) return;

  const colours = KIND_COLOURS[first.kind];
  const boxX = x + CELL_INSET;
  const boxY = top - height + CELL_INSET;
  const boxWidth = width - CELL_INSET * 2;
  const boxHeight = height - CELL_INSET * 2;

  page.drawRectangle({
    x: boxX, y: boxY, width: boxWidth, height: boxHeight,
    color: colours.fill, borderColor: colours.accent, borderWidth: 0.5,
  });
  page.drawRectangle({ x: boxX, y: boxY, width: ACCENT_BAR_WIDTH, height: boxHeight, color: colours.accent });

  const textX = boxX + ACCENT_BAR_WIDTH + CELL_PADDING_X;
  let cursorY = top - CELL_INSET - CELL_PADDING_Y - fontSize;

  lessons.forEach((lesson, index) => {
    if (index > 0) cursorY -= lineHeight * 0.3; // thin gap between stacked lessons
    const lessonColours = KIND_COLOURS[lesson.kind];
    for (const line of wrapText(lesson.title, bold, fontSize, cellWidth)) {
      page.drawText(line, { x: textX, y: cursorY, size: fontSize, font: bold, color: lessonColours.title });
      cursorY -= lineHeight;
    }
    const meta = metaLine(lesson);
    if (meta) {
      for (const line of wrapText(meta, regular, fontSize, cellWidth)) {
        page.drawText(line, { x: textX, y: cursorY, size: fontSize, font: regular, color: MUTED });
        cursorY -= lineHeight;
      }
    }
  });
}

function metaLine(lesson: WeekPdfLesson): string {
  return [lesson.classLabel && `Lớp ${lesson.classLabel}`, lesson.room && `P. ${lesson.room}`]
    .filter((value): value is string => Boolean(value))
    .join(" · ");
}

/** Picks the largest candidate size whose wrapped lines fit every non-empty
 *  slot's row band; falls back to the smallest candidate rather than
 *  throwing when even that cannot fit everything. */
function pickFontSize(
  content: WeekPdfContent, regular: PDFFont, cellWidth: number, availableHeight: number,
): number {
  for (const size of CANDIDATE_FONT_SIZES) {
    const lineHeight = size * LINE_HEIGHT_FACTOR;
    const maxLines = Math.max(1, Math.floor(availableHeight / lineHeight));
    let fits = true;
    for (const row of content.rows) {
      for (const lessons of row.days) {
        if (lessons.length === 0) continue;
        let linesNeeded = 0;
        for (const lesson of lessons) {
          linesNeeded += wrapText(lesson.title, regular, size, cellWidth).length;
          const meta = metaLine(lesson);
          if (meta) linesNeeded += wrapText(meta, regular, size, cellWidth).length;
        }
        if (linesNeeded > maxLines) { fits = false; break; }
      }
      if (!fits) break;
    }
    if (fits) return size;
  }
  return CANDIDATE_FONT_SIZES[CANDIDATE_FONT_SIZES.length - 1] ?? 5;
}

/**
 * Greedy word-wrap at `maxWidth`. Never drops a word: a single word wider
 * than `maxWidth` on its own (rare in Vietnamese, but not impossible for a
 * long compound like a subject/topic string) is hard-broken by character
 * rather than left to overflow the column silently.
 */
function wrapText(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  if (!text) return [];
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    if (!current && font.widthOfTextAtSize(word, size) > maxWidth) {
      lines.push(...hardBreak(word, font, size, maxWidth));
      continue;
    }
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function hardBreak(word: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const parts: string[] = [];
  let chunk = "";
  for (const ch of word) {
    const candidate = chunk + ch;
    if (chunk && font.widthOfTextAtSize(candidate, size) > maxWidth) {
      parts.push(chunk);
      chunk = ch;
    } else {
      chunk = candidate;
    }
  }
  if (chunk) parts.push(chunk);
  return parts;
}
