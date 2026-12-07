"use client";

import React from "react";
import { ArrowRight, Download, Sparkles } from "../ui/icons.js";
import type { QualityCheckSummary } from "./inspector.js";
import type { QualityIssueDTO } from "./quality-issue.js";

export function PreviewActions({
  check,
  issues,
  onEdit,
  onExport,
  exporting,
  editDisabled = false,
  editDisabledReason,
}: {
  check: QualityCheckSummary | null;
  issues: QualityIssueDTO[];
  onEdit: () => void;
  onExport: () => void;
  exporting: boolean;
  editDisabled?: boolean;
  editDisabledReason?: string;
}) {
  const issueCount = issues.length;

  return (
    <aside className="flex flex-col gap-4 rounded-2xl border border-canvas-300 bg-canvas-50 p-4 shadow-sm">
      <div>
        <h2 className="text-sm font-semibold text-ink-900">Tải xuống & lưu</h2>
        <p className="mt-1 text-xs leading-5 text-ink-500">
          {check ? `Điểm kiểm tra ${check.score}/100` : "Đang kiểm tra giáo án…"}
          {issueCount > 0 ? ` · ${issueCount} vấn đề cần xem xét` : ""}
        </p>
      </div>

      <button
        type="button"
        onClick={onExport}
        disabled={exporting}
        className="inline-flex items-center justify-center gap-2 rounded-xl bg-brand-500 px-4 py-3 text-sm font-semibold text-white transition hover:bg-brand-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:cursor-not-allowed disabled:opacity-60"
      >
        <Download className="h-4 w-4" aria-hidden="true" />
        {exporting ? "Đang xuất…" : "Xuất DOCX"}
      </button>

      <div className="border-t border-canvas-200 pt-4">
        <button
          type="button"
          onClick={onEdit}
          disabled={editDisabled}
          aria-disabled={editDisabled}
          title={editDisabled ? editDisabledReason : undefined}
          className="inline-flex w-full items-center justify-between gap-2 rounded-xl border border-brand-200 bg-brand-50 px-4 py-3 text-sm font-semibold text-brand-700 transition hover:bg-brand-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <span className="inline-flex items-center gap-2">
            <Sparkles className="h-4 w-4" aria-hidden="true" />
            Chỉnh sửa nội dung
          </span>
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </aside>
  );
}
