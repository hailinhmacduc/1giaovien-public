import type { MeasuredSlide } from "../../lib/derivatives/deck-measure.js";

/**
 * `MeasuredSlide` cố định dùng cho Task 17 (`buildEditableDeckPptx`) — 1x1
 * JPEG hợp lệ làm nền, kích thước/tỉ lệ 16:9 giống deck thật.
 */
const TINY_JPEG =
  "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEAAAAAAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/2wBDAQMDAwQDBAgEBAgQCwkLEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBD/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAj/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCdABmX/9k=";

const SHARED = { w: 1280, h: 720 };

export const SLIDE_WITH_TWO_BOXES: MeasuredSlide = {
  ...SHARED,
  background: TINY_JPEG,
  notes: [],
  boxes: [
    {
      xPct: 5,
      yPct: 5,
      wPct: 90,
      hPct: 15,
      fontFamily: "Baloo 2",
      fontSizePx: 32,
      bold: true,
      italic: false,
      color: "#1a1a1a",
      align: "center",
      lineHeightPx: 38,
      runs: [{ kind: "text", value: "Phép cộng trong phạm vi 100" }],
    },
    {
      xPct: 5,
      yPct: 25,
      wPct: 90,
      hPct: 20,
      fontFamily: "Asap",
      fontSizePx: 20,
      bold: false,
      italic: false,
      color: "#333333",
      align: "left",
      lineHeightPx: 26,
      runs: [{ kind: "text", value: "Ví dụ: 47 + 25 = 72" }],
    },
  ],
};

export const SLIDE_WITH_MATH: MeasuredSlide = {
  ...SHARED,
  background: TINY_JPEG,
  notes: [],
  boxes: [
    {
      xPct: 5,
      yPct: 5,
      wPct: 90,
      hPct: 15,
      fontFamily: "Asap",
      fontSizePx: 24,
      bold: false,
      italic: false,
      color: "#1a1a1a",
      align: "left",
      lineHeightPx: 30,
      runs: [
        { kind: "text", value: "Công thức: " },
        { kind: "math", value: "\\frac{a}{b}=\\frac{c}{d}" },
      ],
    },
  ],
};

export const SLIDE_WITH_NOTES: MeasuredSlide = {
  ...SHARED,
  background: TINY_JPEG,
  notes: ["Nhắc học sinh đặt tính thẳng cột"],
  boxes: [
    {
      xPct: 5,
      yPct: 5,
      wPct: 90,
      hPct: 15,
      fontFamily: "Asap",
      fontSizePx: 20,
      bold: false,
      italic: false,
      color: "#1a1a1a",
      align: "left",
      lineHeightPx: 26,
      runs: [{ kind: "text", value: "Đặt tính rồi tính" }],
    },
  ],
};

/**
 * Same shape as `SLIDE_WITH_NOTES`, but the note text itself carries every
 * XML/HTML-hostile character the speaker-notes pipeline round-trips end to
 * end (Task 16b): quotes, `&`, `<`/`>`, a newline, and Vietnamese
 * diacritics. Used to prove `buildEditableDeckPptx` writes this out to
 * `ppt/notesSlides/notesSlide1.xml` as valid, well-formed OOXML that still
 * decodes back to the exact original text.
 */
export const SLIDE_WITH_HOSTILE_NOTES: MeasuredSlide = {
  ...SHARED,
  background: TINY_JPEG,
  notes: [`Nhắc "học sinh" mở SGK & so sánh <mục 2>.\nDòng hai: ăâđêôơư — vẫn còn dấu nháy đơn 'ở đây'.`],
  boxes: [
    {
      xPct: 5,
      yPct: 5,
      wPct: 90,
      hPct: 15,
      fontFamily: "Asap",
      fontSizePx: 20,
      bold: false,
      italic: false,
      color: "#1a1a1a",
      align: "left",
      lineHeightPx: 26,
      runs: [{ kind: "text", value: "Đặt tính rồi tính" }],
    },
  ],
};

export const SLIDE_WITH_CHEMISTRY: MeasuredSlide = {
  ...SHARED,
  background: TINY_JPEG,
  notes: [],
  boxes: [
    {
      xPct: 5,
      yPct: 5,
      wPct: 90,
      hPct: 15,
      fontFamily: "Asap",
      fontSizePx: 24,
      bold: false,
      italic: false,
      color: "#1a1a1a",
      align: "left",
      lineHeightPx: 30,
      runs: [
        { kind: "text", value: "Phản ứng: " },
        { kind: "math", value: "\\ce{2H2 + O2 -> 2H2O}" },
      ],
    },
  ],
};

/**
 * Hostile slot text: it spells out the internal OMML run marker verbatim and
 * carries an XML-illegal control character (`\x0B`). Proves a model cannot
 * hijack run substitution by guessing the marker, and that a stray control
 * character never reaches the file.
 */
export const SLIDE_WITH_HOSTILE_SLOT_TEXT: MeasuredSlide = {
  ...SHARED,
  background: TINY_JPEG,
  notes: ["Ghi chú có ký tự điều khiển \u000B ở giữa"],
  boxes: [
    {
      xPct: 5,
      yPct: 5,
      wPct: 90,
      hPct: 15,
      fontFamily: "Asap",
      fontSizePx: 24,
      bold: false,
      italic: false,
      color: "#1a1a1a",
      align: "left",
      lineHeightPx: 30,
      runs: [
        { kind: "text", value: "Mốc giả \u27EAOMML:0:0\u27EB và ký tự điều khiển \u000B ở đây" },
        { kind: "math", value: "\\frac{a}{b}" },
      ],
    },
  ],
};

export const SLIDE_WITH_BAD_MATH: MeasuredSlide = {
  ...SHARED,
  background: TINY_JPEG,
  notes: [],
  boxes: [
    {
      xPct: 5,
      yPct: 5,
      wPct: 90,
      hPct: 15,
      fontFamily: "Asap",
      fontSizePx: 24,
      bold: false,
      italic: false,
      color: "#1a1a1a",
      align: "left",
      lineHeightPx: 30,
      runs: [{ kind: "math", value: "\\overbrace{a+b}^{n}" }],
    },
  ],
};
