"use client";

import { Printer, Download } from "../ui/icons.js";
import type { Printable, PrintableSheet as SheetKey } from "../../lib/homeroom/printables.js";
import { PRINTABLE_SHEETS } from "../../lib/homeroom/printables.js";
import { TERMS } from "../../lib/homeroom/school-year.js";

/**
 * Bản in A4 của một biểu mẫu sổ chủ nhiệm.
 *
 * Không dựng PDF phía máy chủ: hộp thoại In của trình duyệt đã có sẵn "Lưu
 * thành PDF", nên chỉ cần CSS `@media print` giấu thanh công cụ và ép khổ A4.
 * Bản .doc tải qua route riêng để giáo viên còn sửa/ký được.
 */
export function PrintableSheetView({
  classId,
  printable,
  sheet,
  term,
  meetingId = null,
}: {
  classId: string;
  printable: Printable;
  sheet: SheetKey;
  term: string;
  /** Buổi họp đang in biên bản; phải giữ lại khi đổi biểu mẫu qua lại. */
  meetingId?: string | null;
}) {
  const { header, table } = printable;
  const query = (nextSheet: string, nextTerm: string) =>
    `/so-chu-nhiem/${classId}/in?sheet=${nextSheet}&term=${nextTerm}${meetingId ? `&meeting=${meetingId}` : ""}`;

  return (
    <div className="homeroom-print-root">
      <style>{`
        @page { size: A4 landscape; margin: 12mm; }
        @media print {
          .homeroom-print-toolbar { display: none !important; }
          .homeroom-print-sheet { box-shadow: none; border: 0; padding: 0; }
          body { background: #fff; }
        }
        .homeroom-print-sheet table { border-collapse: collapse; width: 100%; }
        .homeroom-print-sheet th, .homeroom-print-sheet td {
          border: 1px solid #333; padding: 4px 6px; font-size: 12px; vertical-align: top;
        }
        .homeroom-print-sheet th { background: #f1f1f1; }
        .homeroom-print-sheet tr { break-inside: avoid; }
      `}</style>

      <div className="homeroom-print-toolbar mb-4 flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-ink-700">Biểu mẫu</span>
          <select
            value={sheet}
            onChange={(event) => { window.location.href = query(event.target.value, term); }}
            className="rounded-lg border border-canvas-300 bg-canvas-50 px-3 py-2 text-sm"
          >
            {PRINTABLE_SHEETS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </label>
        {sheet === "xep-loai" ? (
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium text-ink-700">Kỳ</span>
            <select
              value={term}
              onChange={(event) => { window.location.href = query(sheet, event.target.value); }}
              className="rounded-lg border border-canvas-300 bg-canvas-50 px-3 py-2 text-sm"
            >
              {TERMS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
        ) : null}
        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex items-center gap-2 rounded-lg bg-brand-500 px-3 py-2 text-sm font-medium text-white"
        >
          <Printer className="h-4 w-4" aria-hidden="true" /> In / Lưu PDF
        </button>
        <a
          href={`/api/homeroom/printables/${classId}?sheet=${sheet}&term=${term}${meetingId ? `&meeting=${meetingId}` : ""}`}
          className="inline-flex items-center gap-2 rounded-lg border border-canvas-300 px-3 py-2 text-sm font-medium text-ink-700"
        >
          <Download className="h-4 w-4" aria-hidden="true" /> Tải Word (.doc)
        </a>
      </div>

      <div className="homeroom-print-sheet rounded-lg border border-canvas-300 bg-white p-6 text-ink-900">
        <div className="text-center">
          {header.schoolName ? <p className="text-sm font-semibold uppercase">{header.schoolName}</p> : null}
          <h1 className="mt-2 text-base font-bold uppercase">{header.title}</h1>
          <p className="text-sm">
            Lớp {header.className} — Năm học {header.schoolYear}
            {header.subtitle ? ` — ${header.subtitle}` : ""}
          </p>
        </div>
        <p className="mt-3 text-sm">Giáo viên chủ nhiệm: {header.teacherName ?? "…………………………"}</p>

        {(printable.sections ?? []).map((section) => (
          <div key={section.heading} className="mt-3 text-sm">
            <p className="font-semibold">{section.heading}:</p>
            <p className="whitespace-pre-wrap">{section.body || "…"}</p>
          </div>
        ))}

        <table className="mt-3">
          <thead>
            <tr>{table.columns.map((column) => <th key={column}>{column}</th>)}</tr>
          </thead>
          <tbody>
            {table.rows.map((row, rowIndex) => (
              <tr key={`${row[1] ?? rowIndex}-${rowIndex}`}>
                {row.map((cell, cellIndex) => (
                  <td key={cellIndex} style={{ textAlign: table.leftAlignedColumns.includes(cellIndex) ? "left" : "center" }}>{cell}</td>
                ))}
              </tr>
            ))}
            {table.rows.length === 0 ? (
              <tr><td colSpan={table.columns.length} style={{ textAlign: "center" }}>Chưa có dữ liệu.</td></tr>
            ) : null}
          </tbody>
        </table>

        <p className="mt-8 text-right text-sm">
          GIÁO VIÊN CHỦ NHIỆM
          <br /><br /><br />
          {header.teacherName ?? ""}
        </p>
      </div>
    </div>
  );
}
