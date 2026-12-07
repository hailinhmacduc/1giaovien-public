"use client";

import React, { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import type { LessonPlanV1, LessonPlanV2 } from "@soanday/ai-contracts";
import { Check, ChevronRight, FileText, Loader2, Pencil, Presentation, Save } from "../ui/icons.js";
import { useLessonAutosave, type AutosaveStatus } from "../../hooks/use-lesson-autosave.js";
import { buildArtifactDownloadHref } from "../../lib/artifacts/download-href.js";
import { activityBlockId, resolveBlockId } from "../../lib/editor/block-id.js";
import { Outline } from "./outline.js";
import { Canvas } from "./canvas.js";
import { OutlineV2 } from "./outline-v2.js";
import { createActivityV1, createActivityV2 } from "../../lib/editor/new-activity.js";
import { CanvasV2 } from "./canvas-v2.js";
import { Inspector, type QualityCheckSummary } from "./inspector.js";
import { AiAssistantPanel } from "./ai-assistant-panel.js";
import { EditorTabs, DEFAULT_TAB_ID, type EditorTab } from "./editor-tabs.js";
import { EditorViewToggle, type EditorViewMode } from "./editor-view-toggle.js";
import { LessonDocumentPreview } from "./lesson-document-preview.js";
import { PreviewActions } from "./preview-actions.js";
import type { QualityIssueDTO } from "./quality-issue.js";

const PULSE_CLASS = "pulse-border-once";
const REWRITE_EDIT_DISABLED_REASON = "AI đang soạn lại, vui lòng chờ hoàn tất trước khi chỉnh sửa.";

/** Vietnamese tooltip shown on "Tạo slide" when disabled for a v2 lesson (slide generation is v1-only, see Task 9). */

/**
 * Programmatically starts a file download for `href` by clicking a transient
 * anchor. Used to auto-download the DOCX the moment the export finishes. Not a
 * popup (`window.open`), so it isn't popup-blocked even though it runs after
 * the async export poll rather than directly in the click handler.
 */
export function triggerBrowserDownload(href: string) {
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

/**
 * Scrolls a block into view and, for issue clicks (`pulse: true`), retriggers
 * a one-shot border pulse (see `.pulse-border-once` in `globals.css`).
 * Imperative DOM access is deliberate here — this is a transient visual
 * effect on an element that may belong to a different subtree (Outline vs.
 * Canvas vs. Inspector), and coordinating it through React state/refs across
 * three separate components would add complexity for no behavioral gain.
 */
function scrollAndPulse(id: string, pulse: boolean) {
  const el = document.getElementById(id);
  if (!el) return;

  el.scrollIntoView({ behavior: "smooth", block: "start" });
  if (!pulse) return;

  el.classList.remove(PULSE_CLASS);
  // Force a reflow so re-adding the class restarts the CSS animation even
  // when the same block was just pulsed a moment ago.
  void el.offsetWidth;
  el.classList.add(PULSE_CLASS);
  el.addEventListener("animationend", () => el.classList.remove(PULSE_CLASS), { once: true });
}

/**
 * "Lưu" indicator bound to the autosave hook's status. The raw status text
 * (incl. "Đang lưu…" / "Đã lưu") is rendered verbatim inside an aria-live
 * region — the Task 17 E2E asserts those strings, so they must not be
 * reworded or wrapped away.
 */
export function SaveIndicator({ status }: { status: AutosaveStatus }) {
  const label = status || "Chưa có thay đổi";
  const isSaving = status === "Đang lưu…";
  const isSaved = status === "Đã lưu";
  const isProblem = status === "Xung đột" || status === "Lỗi lưu";

  const Icon = isSaving ? Loader2 : isSaved ? Check : Save;
  const tone = isProblem ? "text-[#de4c4c]" : isSaved ? "text-[#16a668]" : "text-ink-500";

  return (
    <span
      aria-live="polite"
      className={`inline-flex items-center gap-1.5 rounded-lg border border-canvas-300 bg-canvas-50 px-3 py-2 text-sm font-medium ${tone}`}
    >
      <Icon className={`h-4 w-4 ${isSaving ? "animate-spin" : ""}`} aria-hidden="true" />
      {label}
    </span>
  );
}

/**
 * Top-level client editor: wires the autosave hook to the three columns and
 * owns the top bar (breadcrumb + title, action buttons, save indicator,
 * section tabs, conflict banner). `app/(app)/lessons/[id]/page.tsx` (a server
 * component) loads the lesson + quality data and renders this as the client
 * boundary.
 */
export function LessonEditor({
  lessonPlanId,
  title,
  gradeId,
  subjectId,
  educationLevelCode,
  durationMinutes,
  currentVersionId,
  subjectLabel,
  gradeLabel,
  initialContent,
  initialRevision,
  initialRewriteRunId,
  qualityCheck,
  qualityIssues,
}: {
  lessonPlanId: string;
  title: string;
  gradeId: number;
  subjectId: string;
  educationLevelCode: "primary" | "lower_secondary" | "upper_secondary";
  durationMinutes: number;
  currentVersionId: string | null;
  subjectLabel: string;
  gradeLabel: string;
  initialContent: LessonPlanV1 | LessonPlanV2;
  initialRevision: number;
  /** Latest RLS-visible active rewrite run, recovered after a page revisit. */
  initialRewriteRunId: string | null;
  qualityCheck: QualityCheckSummary | null;
  qualityIssues: QualityIssueDTO[];
}) {
  const { content, setBlock, status, conflict, revision, hasPendingChanges } = useLessonAutosave({
    lessonPlanId,
    initial: initialContent,
    initialRevision,
  });

  // Mirrors `content` for the add/remove handlers, which must read the latest
  // activities without being re-created on every keystroke.
  const contentRef = useRef(content);
  contentRef.current = content;

  const [activeActivityIndex, setActiveActivityIndex] = useState<number | null>(null);
  const [activeTabId, setActiveTabId] = useState<string>(DEFAULT_TAB_ID);
  const [viewMode, setViewMode] = useState<EditorViewMode>("read");
  const [rewriteActive, setRewriteActive] = useState(false);
  const [rewriteRunId, setRewriteRunId] = useState<string | null>(initialRewriteRunId);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [templateName, setTemplateName] = useState(title);
  const [templateSaving, setTemplateSaving] = useState(false);
  const [templateMessage, setTemplateMessage] = useState<string | null>(null);
  // Keep only the artifact id. The visible link points back to our API, which
  // creates a fresh short-lived Storage URL when the teacher actually clicks
  // it. Storing the signed URL itself would make a page left open for a few
  // minutes show a link that fails with Supabase InvalidJWT.
  const [downloadArtifactId, setDownloadArtifactId] = useState<string | null>(null);
  // Guards the polling loop: bumped on every new export click (or unmount) so
  // a stale poll from an earlier click can never overwrite state for a newer
  // one, and never touches state after the component is gone.
  const exportTokenRef = useRef(0);

  // Invalidate any in-flight export poll on unmount so it stops calling
  // setState after the component is gone.
  useEffect(() => {
    return () => {
      exportTokenRef.current += 1;
    };
  }, []);

  // The AI commit is revision-fenced. Once it is queued, no editable fields
  // are rendered and all edit entry points remain in read mode until the
  // terminal status reloads the canonical server content.
  useEffect(() => {
    if (rewriteActive) setViewMode("read");
  }, [rewriteActive]);

  const handleSelectActivity = useCallback((index: number) => {
    setActiveActivityIndex(index);
    scrollAndPulse(activityBlockId(index), false);
  }, []);

  // Add/remove rewrite the whole `activities` array through `setBlock`, so the
  // change is autosaved by exactly the same path as editing a field. Both
  // select the affected position afterwards and scroll the canvas there, so a
  // new activity is immediately visible and ready to fill in.
  const handleAddActivity = useCallback((index: number) => {
    if (rewriteActive) return;
    const current = contentRef.current;
    const activity = current.schemaVersion === "lesson-plan-v2" ? createActivityV2() : createActivityV1();
    const next = [...current.activities];
    const at = Math.max(0, Math.min(index, next.length));
    next.splice(at, 0, activity as (typeof next)[number]);
    setBlock(["activities"], next);
    setActiveActivityIndex(at);
    window.setTimeout(() => scrollAndPulse(activityBlockId(at), true), 0);
  }, [rewriteActive, setBlock]);

  const handleRemoveActivity = useCallback((index: number) => {
    if (rewriteActive) return;
    const current = contentRef.current;
    // Both schemas require `activities.min(1)`; removing the last one would
    // make the next autosave fail validation.
    if (current.activities.length <= 1) return;
    const next = current.activities.filter((_, position) => position !== index);
    setBlock(["activities"], next);
    setActiveActivityIndex(null);
  }, [rewriteActive, setBlock]);

  const requestEditMode = useCallback(() => {
    if (rewriteActive) return;
    setViewMode("edit");
  }, [rewriteActive]);

  const handleSelectIssue = useCallback((targetPath: string) => {
    const id = resolveBlockId(targetPath);
    if (!id) return;
    if (viewMode === "read") {
      requestEditMode();
      window.setTimeout(() => scrollAndPulse(id, true), 0);
      return;
    }
    scrollAndPulse(id, true);
  }, [viewMode, requestEditMode]);

  const handleSelectTab = useCallback((tab: EditorTab) => {
    setActiveTabId(tab.id);
    if (tab.targetId) scrollAndPulse(tab.targetId, false);
  }, []);

  const effectiveViewMode: EditorViewMode = rewriteActive ? "read" : viewMode;
  const rewriteDisabled = hasPendingChanges || conflict;

  async function handleExport() {
    const token = ++exportTokenRef.current;
    setExporting(true);
    setExportError(null);
    setDownloadArtifactId(null);
    try {
      const response = await fetch(`/api/lesson-plans/${lessonPlanId}/exports`, { method: "POST" });
      if (!response.ok) {
        throw new Error(`request failed with status ${response.status}`);
      }
      const { artifactId } = (await response.json()) as { artifactId: string };
      await pollForExport(artifactId, token);
    } catch {
      if (exportTokenRef.current === token) {
        setExportError("Chức năng xuất DOCX chưa sẵn sàng. Vui lòng thử lại sau.");
        setExporting(false);
      }
    }
  }

  async function handleSaveTemplate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTemplateSaving(true);
    setTemplateMessage(null);
    try {
      const response = await fetch("/api/templates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: templateName,
          description: `Mẫu từ giáo án ${title}`,
          gradeId,
          subjectId,
          educationLevelCode,
          durationMinutes,
          inputConfig: { topicMode: "free_topic", topic: content.metadata.title },
          content: currentVersionId ? content : null,
        }),
      });
      if (!response.ok) throw new Error("save template failed");
      setTemplateMessage("Đã lưu mẫu giáo án.");
      setTemplateOpen(false);
    } catch {
      setTemplateMessage("Không lưu được mẫu giáo án. Vui lòng thử lại.");
    } finally {
      setTemplateSaving(false);
    }
  }

  /**
   * Polls `GET /api/artifacts/[artifactId]/download` roughly once a second
   * until the render worker marks the artifact `ready` (the artifact id is
   * then used to build a first-party download link) or `failed` (Vietnamese
   * error notice). `token` is this
   * call's `exportTokenRef` value at the time it started — if a later
   * `handleExport` click bumps the ref, this loop stops touching state
   * (a newer export superseded it) instead of racing it.
   */
  async function pollForExport(artifactId: string, token: number) {
    const POLL_INTERVAL_MS = 1000;
    while (exportTokenRef.current === token) {
      const response = await fetch(`/api/artifacts/${artifactId}/download`);
      if (!response.ok) {
        throw new Error(`request failed with status ${response.status}`);
      }
      const data = (await response.json()) as { status: "pending" | "ready" | "failed" };
      if (exportTokenRef.current !== token) return;

      if (data.status === "ready") {
        setDownloadArtifactId(artifactId);
        setExporting(false);
        // Auto-start the download so one click on "Xuất DOCX" delivers the
        // file, instead of only revealing a "Tải xuống" link the teacher then
        // has to find and click. The endpoint 307-redirects to a signed
        // Storage URL carrying Content-Disposition: attachment, so this
        // downloads (it never opens a popup, so it isn't popup-blocked). The
        // visible link stays as a manual fallback.
        triggerBrowserDownload(buildArtifactDownloadHref(artifactId));
        return;
      }
      if (data.status === "failed") {
        setExportError("Xuất DOCX thất bại. Vui lòng thử lại.");
        setExporting(false);
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {/* Top bar: breadcrumb + title, action buttons + save indicator, tabs */}
      <div className="lesson-editor-chrome flex flex-col gap-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <nav aria-label="Đường dẫn" className="flex items-center gap-1 text-xs text-ink-500">
              <span>Kho giáo án</span>
              <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate text-ink-700">{title}</span>
            </nav>
            <div className="mt-1 flex items-center gap-2">
              <h1 className="text-xl font-bold text-ink-900 md:text-2xl">
                {subjectLabel} · {gradeLabel} · {title}
              </h1>
              <button
                type="button"
                disabled
                title="Sắp có"
                aria-label="Đổi tên bài dạy"
                className="flex h-8 w-8 shrink-0 cursor-not-allowed items-center justify-center rounded-lg text-ink-300"
              >
                <Pencil className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => { setTemplateOpen((open) => !open); setTemplateMessage(null); }}
              className="inline-flex items-center justify-center gap-2 rounded-lg border border-canvas-300 bg-canvas-50 px-4 py-2 text-sm font-medium text-ink-900 transition hover:bg-canvas-100 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
            >
              Lưu thành mẫu
            </button>
            <button
              type="button"
              onClick={handleExport}
              disabled={exporting}
              className="inline-flex items-center justify-center gap-2 rounded-lg border border-canvas-300 bg-canvas-50 px-4 py-2 text-sm font-medium text-ink-900 transition hover:bg-canvas-100 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
            >
              <FileText className="h-4 w-4" aria-hidden="true" />
              {exporting ? "Đang xuất…" : "Xuất DOCX"}
            </button>
            <Link
              href={currentVersionId ? `/toolkit/slides?versionId=${encodeURIComponent(currentVersionId)}` : "#"}
              aria-disabled={!currentVersionId}
              className={`inline-flex items-center justify-center gap-2 rounded-lg border border-canvas-300 bg-canvas-50 px-4 py-2 text-sm font-medium ${currentVersionId ? "text-ink-900 hover:bg-canvas-100" : "cursor-not-allowed text-ink-300"}`}
              onClick={(event) => { if (!currentVersionId) event.preventDefault(); }}
            >
              <Presentation className="h-4 w-4" aria-hidden="true" />
              Tạo slide
            </Link>
            <EditorViewToggle
              value={effectiveViewMode}
              editDisabled={rewriteActive}
              editDisabledReason={REWRITE_EDIT_DISABLED_REASON}
              onChange={(mode) => {
                if (rewriteActive) return;
                if (mode === "edit") requestEditMode(); else setViewMode(mode);
              }}
            />
            <SaveIndicator status={status} />
          </div>
        </div>

        {templateOpen ? (
          <form onSubmit={handleSaveTemplate} className="flex flex-wrap items-end gap-3 rounded-xl border border-brand-200 bg-brand-50 p-3">
            <label className="flex min-w-64 flex-1 flex-col gap-1 text-xs font-medium text-ink-700">
              Tên mẫu giáo án
              <input value={templateName} onChange={(event) => setTemplateName(event.target.value)} required maxLength={120} className="rounded-lg border border-canvas-300 bg-canvas-50 px-3 py-2 text-sm text-ink-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100" />
            </label>
            <button type="submit" disabled={templateSaving} className="rounded-lg bg-brand-500 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-600 disabled:cursor-not-allowed disabled:opacity-60">{templateSaving ? "Đang lưu…" : "Lưu mẫu"}</button>
            <button type="button" onClick={() => setTemplateOpen(false)} className="rounded-lg border border-canvas-300 bg-canvas-50 px-4 py-2 text-sm font-medium text-ink-700 hover:bg-canvas-100">Hủy</button>
          </form>
        ) : null}
        {templateMessage ? <p role="status" className="text-xs text-ink-600">{templateMessage}</p> : null}

        {(exportError || (downloadArtifactId && !exporting)) && (
          <div className="flex flex-wrap items-center gap-3">
            {exportError && (
              <p role="alert" className="text-xs text-[#de4c4c]">
                {exportError}
              </p>
            )}
            {downloadArtifactId && !exporting && !exportError && (
              <p aria-live="polite" className="flex items-center gap-2 text-xs text-[#16a668]">
                <span>Đã xuất</span>
                <a
                  href={buildArtifactDownloadHref(downloadArtifactId)}
                  download
                  className="font-medium text-brand-700 underline underline-offset-2 hover:text-brand-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
                >
                  Tải xuống
                </a>
              </p>
            )}
          </div>
        )}

        {rewriteActive ? (
          <p className="rounded-xl border border-brand-200 bg-brand-50 px-4 py-3 text-sm text-brand-800">
            {REWRITE_EDIT_DISABLED_REASON}
          </p>
        ) : null}

        <EditorTabs activeId={activeTabId} onSelect={handleSelectTab} />
      </div>

      {conflict && (
        <div
          role="alert"
          className="lesson-editor-chrome flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-300 bg-red-50 px-5 py-3"
        >
          <p className="text-sm text-red-700">
            Giáo án đã được cập nhật ở nơi khác. Nội dung chỉnh sửa gần đây nhất có thể chưa được lưu — hãy tải lại
            trang để xem bản mới nhất.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex shrink-0 items-center justify-center rounded-md bg-red-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-red-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600"
          >
            Tải lại trang
          </button>
        </div>
      )}

      <div className={effectiveViewMode === "read"
        ? "lesson-preview-layout grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_320px]"
        : "grid grid-cols-1 gap-4 lg:grid-cols-[240px_minmax(0,1fr)] xl:grid-cols-[240px_minmax(0,1fr)_340px]"}
      >
        <aside key="lesson-editor-outline" className={effectiveViewMode === "read" ? "hidden" : "lg:sticky lg:top-6 lg:self-start"}>
          {effectiveViewMode === "edit" ? (content.schemaVersion === "lesson-plan-v2" ? (
            <OutlineV2 activities={content.activities} activeIndex={activeActivityIndex} onSelect={handleSelectActivity} onAdd={handleAddActivity} onRemove={handleRemoveActivity} />
          ) : (
            <Outline activities={content.activities} activeIndex={activeActivityIndex} onSelect={handleSelectActivity} onAdd={handleAddActivity} onRemove={handleRemoveActivity} />
          )) : null}
        </aside>

        <main key="lesson-editor-content" className="min-w-0">
          {effectiveViewMode === "read" ? <LessonDocumentPreview content={content} /> : content.schemaVersion === "lesson-plan-v2" ? (
            <CanvasV2 content={content} onFieldChange={setBlock} activeActivityIndex={activeActivityIndex} />
          ) : (
            <Canvas content={content} onFieldChange={setBlock} activeActivityIndex={activeActivityIndex} />
          )}
        </main>

        <aside key="lesson-editor-inspector" className={effectiveViewMode === "read"
          ? "flex flex-col gap-4 xl:sticky xl:top-6 xl:self-start"
          : "flex flex-col gap-4 lg:col-span-2 xl:col-span-1 xl:sticky xl:top-6 xl:self-start"}
        >
          <Inspector
            check={qualityCheck}
            issues={qualityIssues}
            onSelectIssue={handleSelectIssue}
            lessonPlanId={lessonPlanId}
            expectedRevision={revision}
            initialRewriteRunId={rewriteRunId}
            rewriteDisabled={rewriteDisabled}
            onRewriteActiveChange={setRewriteActive}
            onRewriteCompleted={() => undefined}
            onRewriteRunChange={setRewriteRunId}
          />
          {effectiveViewMode === "read" ? (
            <PreviewActions
              check={qualityCheck}
              issues={qualityIssues}
              onEdit={requestEditMode}
              onExport={handleExport}
              exporting={exporting}
              editDisabled={rewriteActive}
              editDisabledReason={REWRITE_EDIT_DISABLED_REASON}
            />
          ) : <AiAssistantPanel />}
        </aside>
      </div>
    </div>
  );
}
