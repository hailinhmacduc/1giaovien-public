"use client";

import type { LucideIcon } from "../ui/icons.js";
import { AlertCircle, AlertTriangle, ChevronRight, Info } from "../ui/icons.js";

/** Client-side shape of a `quality_issues` row, mapped from snake_case in `page.tsx`. */
export interface QualityIssueDTO {
  id: string;
  ruleKey: string;
  severity: string;
  targetPath: string;
  messageVi: string;
  rationaleVi: string;
  suggestedAction: string | null;
}

const SEVERITY_LABEL_VI: Record<string, string> = { error: "Lỗi", warning: "Cảnh báo", info: "Gợi ý" };

/**
 * Icon + colour per severity. The icon is decorative (`aria-hidden`) — the
 * Vietnamese severity text below it carries the same meaning, so information
 * is never conveyed by colour/shape alone.
 */
interface SeverityStyle {
  icon: LucideIcon;
  className: string;
}
const INFO_STYLE: SeverityStyle = { icon: Info, className: "text-brand-600" };
const SEVERITY_STYLE: Record<string, SeverityStyle> = {
  error: { icon: AlertCircle, className: "text-[#de4c4c]" },
  warning: { icon: AlertTriangle, className: "text-[#e8a020]" },
  info: INFO_STYLE,
};

/**
 * Right column, one issue: severity (icon + text), the plain-language
 * message + rationale, click-to-locate on the canvas (scrolls the target
 * block into view and pulses it once — behaviour owned by `lesson-editor.tsx`).
 */
export function QualityIssueItem({
  issue,
  onSelect,
}: {
  issue: QualityIssueDTO;
  onSelect: (targetPath: string) => void;
}) {
  const severityLabel = SEVERITY_LABEL_VI[issue.severity] ?? issue.severity;
  const style = SEVERITY_STYLE[issue.severity] ?? INFO_STYLE;
  const Icon = style.icon;
  return (
    <li>
      <button
        type="button"
        onClick={() => onSelect(issue.targetPath)}
        className="flex w-full items-start gap-2.5 rounded-xl border border-canvas-300 bg-canvas-50 px-3 py-2.5 text-left transition hover:bg-canvas-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
      >
        <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${style.className}`} aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className={`text-xs font-semibold ${style.className}`}>{severityLabel}</span>
          <span className="mt-0.5 block text-sm font-medium text-ink-900">{issue.messageVi}</span>
          <span className="mt-0.5 block text-xs text-ink-500">{issue.rationaleVi}</span>
        </span>
        <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-ink-300" aria-hidden="true" />
      </button>
    </li>
  );
}
