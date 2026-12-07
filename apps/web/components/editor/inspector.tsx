"use client";

import { ShieldCheck } from "../ui/icons.js";
import { QualityIssueItem, type QualityIssueDTO } from "./quality-issue.js";
import { ScoreGauge } from "./score-gauge.js";
import { LessonAiRewrite } from "./lesson-ai-rewrite.js";

/** Client-side shape of the latest `quality_checks` row for the lesson's current version. */
export interface QualityCheckSummary {
  score: number;
  breakdown: Record<string, number>;
}

const BAND_THRESHOLDS: { min: number; label: string; color: string }[] = [
  { min: 90, label: "Rất tốt", color: "#16a668" },
  { min: 80, label: "Tốt", color: "#16a668" },
  { min: 65, label: "Cần cải thiện", color: "#e8a020" },
  { min: 0, label: "Cần xem lại", color: "#de4c4c" },
];

function bandFor(score: number): { label: string; color: string } {
  const band = BAND_THRESHOLDS.find((entry) => score >= entry.min);
  return band ?? { label: "Cần xem lại", color: "#de4c4c" };
}

/** No check yet (e.g. generation just finished and quality-check hasn't run) shows a waiting state, not a fake 0. */
function QualityScore({ check }: { check: QualityCheckSummary | null }) {
  if (!check) {
    return (
      <div className="rounded-xl border border-canvas-300 bg-canvas-100 p-4 text-center">
        <p className="text-sm text-ink-500">Đang chờ kiểm tra chất lượng…</p>
      </div>
    );
  }

  const band = bandFor(check.score);
  return (
    <div className="flex items-center gap-4 rounded-xl border border-canvas-300 bg-canvas-100 p-4">
      <ScoreGauge score={check.score} band={band.label} color={band.color} />
      <div className="min-w-0">
        <p className="flex items-baseline gap-1">
          <span className="text-3xl font-bold text-ink-900">{check.score}</span>
          <span className="text-sm text-ink-500">/100</span>
        </p>
        <p className="mt-0.5 text-sm font-medium" style={{ color: band.color }}>
          {band.label}
        </p>
      </div>
    </div>
  );
}

/**
 * Right column ("Kiểm tra giáo án"): quality score gauge + issue list, and the
 * "AI sửa" entry point.
 *
 * The heading used to read "AI kiểm tra chất lượng", which overclaimed twice
 * over: the check is a deterministic rule pass, not a model call, and for a
 * long time it only had three structural rules that a schema-valid plan passes
 * by construction — so every lesson in production scored 100/100, including
 * empty fallback shells. The rules now measure substance (see
 * `runDeterministicQualityV2`); the title now says what actually runs.
 */
export function Inspector({
  check,
  issues,
  onSelectIssue,
  lessonPlanId,
  expectedRevision,
  initialRewriteRunId,
  rewriteDisabled,
  onRewriteActiveChange,
  onRewriteCompleted,
  onRewriteRunChange,
}: {
  check: QualityCheckSummary | null;
  issues: QualityIssueDTO[];
  onSelectIssue: (targetPath: string) => void;
  lessonPlanId: string;
  expectedRevision: number;
  initialRewriteRunId: string | null;
  rewriteDisabled: boolean;
  onRewriteActiveChange: (active: boolean) => void;
  onRewriteCompleted: () => void;
  onRewriteRunChange: (runId: string | null) => void;
}) {
  const issueCount = issues.length;
  return (
    <div className="flex flex-col gap-4 rounded-2xl border border-canvas-300 bg-canvas-50 p-4 shadow-sm">
      <div className="flex items-center gap-2">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-100 text-brand-600">
          <ShieldCheck className="h-5 w-5" aria-hidden="true" />
        </span>
        <h2 className="text-sm font-semibold text-ink-900">Kiểm tra giáo án</h2>
      </div>

      <QualityScore check={check} />

      <div>
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-500">Vấn đề cần xem xét</h3>
        {issueCount === 0 ? (
          <p className="text-sm text-ink-500">
            {check ? "Không phát hiện vấn đề nào." : "Chưa có dữ liệu kiểm tra chất lượng."}
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {issues.map((issue) => (
              <QualityIssueItem key={issue.id} issue={issue} onSelect={onSelectIssue} />
            ))}
          </ul>
        )}
      </div>

      <LessonAiRewrite
        lessonPlanId={lessonPlanId}
        expectedRevision={expectedRevision}
        initialRunId={initialRewriteRunId}
        disabled={rewriteDisabled}
        onActiveChange={onRewriteActiveChange}
        onCompleted={onRewriteCompleted}
        onRunChange={onRewriteRunChange}
      />
    </div>
  );
}
