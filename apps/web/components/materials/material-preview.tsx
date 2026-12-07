"use client";

import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import JSZip from "jszip";
import * as XLSX from "xlsx";
import { Download, Eye, Loader2, X } from "../ui/icons.js";

export interface MaterialPreviewItem {
  id: string;
  filename: string;
  mime_type: string;
  status: "pending" | "processing" | "ready" | "failed";
  error_code: string | null;
}

type PreviewKind = "pdf" | "text" | "docx" | "spreadsheet" | "unsupported";
type SpreadsheetSheet = { name: string; rows: string[][] };

function previewKind(mimeType: string): PreviewKind {
  if (mimeType === "application/pdf") return "pdf";
  if (mimeType === "text/plain" || mimeType === "text/csv") return "text";
  if (mimeType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") return "docx";
  if (mimeType === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" || mimeType === "application/vnd.ms-excel") return "spreadsheet";
  return "unsupported";
}

function decodeXmlEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_match, entity: string) => {
    const normalized = entity.toLowerCase();
    if (normalized === "amp") return "&";
    if (normalized === "lt") return "<";
    if (normalized === "gt") return ">";
    if (normalized === "quot") return '"';
    if (normalized === "apos") return "'";
    if (normalized.startsWith("#x")) return String.fromCodePoint(parseInt(normalized.slice(2), 16));
    if (normalized.startsWith("#")) return String.fromCodePoint(parseInt(normalized.slice(1), 10));
    return "";
  });
}

function readDocxXml(xml: string): string {
  return decodeXmlEntities(
    xml
      .replace(/<w:tab\s*\/?\s*>/gi, "\t")
      .replace(/<w:br\s*\/?\s*>/gi, "\n")
      .replace(/<\/w:p\s*>/gi, "\n")
      .replace(/<[^>]+>/g, "")
      .replace(/[ \t]+/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim(),
  );
}

async function loadDocxPreview(response: Response): Promise<string> {
  const zip = await JSZip.loadAsync(await response.arrayBuffer());
  const document = zip.file("word/document.xml");
  if (!document) throw new Error("docx_document_missing");
  return readDocxXml(await document.async("string"));
}

async function loadSpreadsheetPreview(response: Response): Promise<SpreadsheetSheet[]> {
  const workbook = XLSX.read(await response.arrayBuffer(), { type: "array", dense: true, cellText: true, cellDates: false });
  return workbook.SheetNames.slice(0, 30).map((name) => {
    const sheet = workbook.Sheets[name];
    const rawRows = sheet ? XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: "" }) as unknown[] : [];
    const rows = rawRows.slice(0, 200).map((row) => Array.isArray(row) ? row.slice(0, 30).map((cell) => String(cell ?? "")) : [String(row ?? "")]);
    return { name, rows };
  });
}

export function MaterialPreview({ item, onClose }: { item: MaterialPreviewItem; onClose: () => void }) {
  const kind = useMemo(() => previewKind(item.mime_type), [item.mime_type]);
  const previewUrl = `/api/materials/${encodeURIComponent(item.id)}/preview`;
  const downloadUrl = `/api/materials/${encodeURIComponent(item.id)}/download?download=1`;
  const [text, setText] = useState<string | null>(null);
  const [sheets, setSheets] = useState<SpreadsheetSheet[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    if (kind === "unsupported") {
      setLoading(false);
      return;
    }
    if (kind === "pdf") {
      setLoading(true);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setText(null);
    setSheets(null);
    void fetch(previewUrl, { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error("preview_load_failed");
        if (kind === "text") return response.text().then(setText);
        if (kind === "docx") return loadDocxPreview(response).then(setText);
        return loadSpreadsheetPreview(response).then(setSheets);
      })
      .catch((loadError: unknown) => {
        if (loadError instanceof DOMException && loadError.name === "AbortError") return;
        setError("Không thể mở bản xem trước. Bạn vẫn có thể tải file gốc xuống.");
      })
      .finally(() => setLoading(false));
    return () => controller.abort();
  }, [kind, previewUrl]);

  const modal = (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-ink-900/50 p-3 backdrop-blur-sm sm:p-6" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section role="dialog" aria-modal="true" aria-label={`Xem trước ${item.filename}`} className="flex min-h-0 max-h-[calc(100dvh-1.5rem)] w-full max-w-5xl flex-col overflow-hidden rounded-2xl bg-canvas-50 shadow-2xl sm:max-h-[calc(100dvh-3rem)]" onClick={(event) => event.stopPropagation()}>
        <header className="flex shrink-0 items-start justify-between gap-4 border-b border-canvas-200 px-4 py-3 sm:px-6">
          <div className="min-w-0">
            <h2 className="truncate text-lg font-semibold text-ink-900">{item.filename}</h2>
            <p className="mt-0.5 text-xs text-ink-500">Xem trước riêng tư · không chia sẻ ra ngoài tổ chức</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Đóng xem trước" className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-canvas-300 text-ink-600 hover:bg-canvas-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"><X className="h-5 w-5" aria-hidden="true" /></button>
        </header>

        <div className="min-h-0 flex-1 overflow-auto p-3 sm:p-5">
          {loading && kind !== "pdf" ? <div className="flex min-h-64 items-center justify-center gap-2 text-sm text-ink-500" role="status" aria-live="polite"><Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />Đang tạo bản xem trước…</div> : null}
          {error ? <div role="alert" className="rounded-xl bg-red-50 px-4 py-5 text-sm text-red-700">{error}</div> : null}
          {!error && kind === "pdf" ? <div className="relative min-h-[min(72dvh,720px)]">
            <iframe title={`Xem trước ${item.filename}`} src={previewUrl} onLoad={() => setLoading(false)} onError={() => { setError("Không thể mở bản xem trước. Bạn vẫn có thể tải file gốc xuống."); setLoading(false); }} className={`h-[min(72dvh,720px)] w-full rounded-xl border border-canvas-200 bg-white transition-opacity duration-200 ${loading ? "opacity-0" : "opacity-100"}`} />
            {loading ? <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 rounded-xl border border-canvas-200 bg-white text-sm text-ink-500" role="status" aria-live="polite"><Loader2 className="h-6 w-6 animate-spin text-brand-500" aria-hidden="true" /><span>Đang tải bản xem trước…</span><span className="text-xs text-ink-400">Tài liệu lớn có thể cần thêm vài giây</span></div> : null}
          </div> : null}
          {!loading && !error && kind === "text" ? <pre className="min-h-64 whitespace-pre-wrap break-words rounded-xl border border-canvas-200 bg-white p-4 font-mono text-sm leading-6 text-ink-800">{text || "(Tài liệu không có nội dung văn bản)"}</pre> : null}
          {!loading && !error && kind === "docx" ? <article className="min-h-64 whitespace-pre-wrap rounded-xl border border-canvas-200 bg-white p-5 text-sm leading-7 text-ink-800">{text || "(Tài liệu không có nội dung văn bản)"}</article> : null}
          {!loading && !error && kind === "spreadsheet" ? <div className="space-y-5">{sheets?.length ? sheets.map((sheet) => <section key={sheet.name}><h3 className="mb-2 text-sm font-semibold text-ink-900">{sheet.name}</h3><div className="overflow-auto rounded-xl border border-canvas-200 bg-white"><table className="min-w-full border-collapse text-left text-sm"><tbody>{sheet.rows.map((row, rowIndex) => <tr key={`${sheet.name}-${rowIndex}`} className="border-b border-canvas-100 last:border-b-0">{row.map((cell, cellIndex) => <td key={`${rowIndex}-${cellIndex}`} className="whitespace-pre-wrap px-3 py-2 align-top text-ink-800">{cell}</td>)}</tr>)}</tbody></table></div></section>) : <p className="rounded-xl border border-canvas-200 bg-white px-4 py-5 text-sm text-ink-500">(Bảng tính không có dữ liệu)</p>}</div> : null}
          {!loading && !error && kind === "unsupported" ? <div className="rounded-xl border border-canvas-200 bg-white px-4 py-5 text-sm text-ink-600">Định dạng này chưa có trình xem trực tiếp. Bạn có thể tải file gốc xuống.</div> : null}
        </div>

        <footer className="flex shrink-0 justify-end gap-2 border-t border-canvas-200 px-4 py-3 sm:px-6">
          <a href={downloadUrl} className="inline-flex items-center gap-1.5 rounded-lg border border-brand-200 px-3 py-2 text-sm font-medium text-brand-700 hover:bg-brand-50"><Download className="h-4 w-4" aria-hidden="true" />Tải xuống</a>
          <button type="button" onClick={onClose} className="inline-flex items-center gap-1.5 rounded-lg bg-brand-500 px-3 py-2 text-sm font-medium text-white hover:bg-brand-600"><Eye className="h-4 w-4" aria-hidden="true" />Đóng</button>
        </footer>
      </section>
    </div>
  );

  return typeof document === "undefined" ? modal : createPortal(modal, document.body);
}
