"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Card } from "../../ui/card.js";
import type { CatalogOption } from "./exam-matrix-panel.js";

/**
 * "Tạo đề theo kho giáo án": chọn bài đã soạn → AI soạn câu hỏi thật từ nội dung
 * bài → câu vào ngân hàng → (tuỳ chọn) sinh đề theo ma trận chuẩn ngay.
 *
 * Mọi câu AI soạn đều nằm lại trong ngân hàng, nên lần sau lập ma trận ở tab
 * "Ma trận & sinh đề" vẫn bốc được — không còn cảnh đề tạo xong là bỏ đó.
 */

const ASSESSMENT_TYPES = [
  { id: "regular", label: "Thường xuyên", hint: "Bài ngắn, ôn một vài bài" },
  { id: "midterm", label: "Giữa học kỳ", hint: "Có ma trận + bản đặc tả" },
  { id: "final", label: "Cuối học kỳ", hint: "Có ma trận + bản đặc tả" },
] as const;

const ASSESSMENT_TITLE: Record<string, string> = {
  regular: "Đề kiểm tra thường xuyên",
  midterm: "Đề kiểm tra giữa học kỳ",
  final: "Đề kiểm tra cuối học kỳ",
};

const AUTHOR_ERROR: Record<string, string> = {
  lesson_scope_mismatch: "Giáo án không thuộc tài khoản của bạn.",
  lesson_not_found: "Không tìm thấy giáo án (có thể đã bị xoá).",
  empty_lesson_plan: "Giáo án chưa có nội dung để soạn câu hỏi.",
  no_valid_question: "AI chưa soạn được câu hợp lệ cho bài này. Thử lại.",
  invalid_model_output: "AI trả về dữ liệu lỗi. Thử lại.",
  ai_call_failed: "Không gọi được AI. Thử lại sau ít phút.",
  authoring_failed: "Soạn câu hỏi thất bại. Thử lại.",
  missing: "Không còn theo dõi được lượt soạn này. Kiểm tra ngân hàng câu hỏi.",
};

const OUTPUT_ERROR: Record<string, string> = {
  empty_question_bank: "Ngân hàng chưa có câu nào dùng được — AI chưa soạn được câu nào.",
  invalid_blueprint: "Ma trận không hợp lệ.",
  storage_upload_failed: "Không lưu được tệp đề. Thử lại sau ít phút.",
  generation_failed: "Sinh đề thất bại. Thử lại.",
  queue_unavailable: "Hệ thống đang bận, chưa xếp được việc sinh đề. Thử lại.",
};

interface LessonRow {
  id: string;
  title: string;
  grade_id: number;
  subject_id: string;
  education_level_code: "primary" | "lower_secondary" | "upper_secondary";
  current_version_id: string;
}

interface AuthorJob {
  id: string;
  topic: string;
  state: "running" | "completed" | "failed" | "missing";
  result?: { inserted: number; rejected: number; duplicates: number };
  errorCode?: string;
}

interface OutputRow {
  id: string;
  blueprint_id: string;
  status: string;
  variant_count: number;
  error_code: string | null;
  created_at: string;
  content: {
    title?: string;
    totalPoints?: number;
    shortages?: { needed: number; available: number }[];
  } | null;
}

export function ExamLessonPanel({
  grades,
  subjects,
  onBankChanged,
  onOpenBank,
}: {
  grades: CatalogOption[];
  subjects: CatalogOption[];
  onBankChanged: () => void;
  onOpenBank: () => void;
}) {
  const [lessons, setLessons] = useState<LessonRow[] | null>(null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [assessmentType, setAssessmentType] = useState<string>("midterm");
  const [title, setTitle] = useState("");
  const [periodsPerYear, setPeriodsPerYear] = useState(140);
  const [variantCount, setVariantCount] = useState(1);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const [jobs, setJobs] = useState<AuthorJob[]>([]);
  const [outputs, setOutputs] = useState<OutputRow[]>([]);

  const gradeName = useMemo(() => new Map(grades.map((grade) => [String(grade.id), grade.name_vi])), [grades]);
  const subjectName = useMemo(() => new Map(subjects.map((subject) => [String(subject.id), subject.name_vi])), [subjects]);

  const loadLessons = useCallback(async (q: string) => {
    const response = await fetch(`/api/exams/lessons${q ? `?q=${encodeURIComponent(q)}` : ""}`);
    if (!response.ok) {
      setLessons([]);
      return;
    }
    const payload = await response.json();
    setLessons(payload.items ?? []);
  }, []);

  const loadOutputs = useCallback(async () => {
    const response = await fetch("/api/exams/outputs");
    if (!response.ok) return;
    const payload = await response.json();
    setOutputs(payload.items ?? []);
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => { void loadLessons(query.trim()); }, 250);
    return () => clearTimeout(timer);
  }, [loadLessons, query]);
  useEffect(() => { void loadOutputs(); }, [loadOutputs]);

  // Giữ bài đã chọn kể cả khi ô tìm kiếm lọc mất nó khỏi danh sách.
  const [known, setKnown] = useState<Map<string, LessonRow>>(new Map());
  useEffect(() => {
    if (!lessons) return;
    setKnown((current) => {
      const next = new Map(current);
      for (const lesson of lessons) next.set(lesson.id, lesson);
      return next;
    });
  }, [lessons]);

  const selectedLessons = useMemo(
    () => selected.map((id) => known.get(id)).filter((lesson): lesson is LessonRow => Boolean(lesson)),
    [known, selected],
  );
  const anchor = selectedLessons[0];

  // Hỏi lại tiến độ khi còn lượt soạn hoặc lượt sinh đề đang chạy; hết thì dừng.
  const authoring = jobs.some((job) => job.state === "running");
  const generating = outputs.some((output) => output.status === "queued" || output.status === "processing");
  useEffect(() => {
    if (!authoring && !generating) return undefined;
    const timer = setInterval(async () => {
      if (authoring) {
        const response = await fetch(`/api/exams/authoring?ids=${jobs.map((job) => job.id).join(",")}`);
        if (response.ok) {
          const payload = await response.json() as { items: Omit<AuthorJob, "topic">[] };
          setJobs((current) => current.map((job) => ({ ...job, ...(payload.items.find((item) => item.id === job.id) ?? {}) })));
        }
      }
      if (generating) void loadOutputs();
    }, 3000);
    return () => clearInterval(timer);
  }, [authoring, generating, jobs, loadOutputs]);

  // Dọn thông báo "đang soạn" khi mọi việc đã xong, để nó không mâu thuẫn với kết quả bên dưới.
  useEffect(() => {
    if (authoring || generating) return;
    setNotice((current) => (current?.text.startsWith("AI đang soạn") ? null : current));
  }, [authoring, generating]);

  // Soạn xong thì ngân hàng đã đổi: báo màn cha tải lại số câu và độ phủ.
  const finishedCount = jobs.filter((job) => job.state !== "running").length;
  useEffect(() => { if (finishedCount > 0) onBankChanged(); }, [finishedCount, onBankChanged]);

  function toggle(lesson: LessonRow) {
    setSelected((current) => current.includes(lesson.id)
      ? current.filter((id) => id !== lesson.id)
      : [...current, lesson.id]);
  }

  /** Một đề chỉ cho một lớp, một môn: chọn bài lệch lớp/môn thì khoá lại. */
  function blockedReason(lesson: LessonRow): string | null {
    if (!anchor || selected.includes(lesson.id)) return null;
    if (lesson.grade_id !== anchor.grade_id || lesson.subject_id !== anchor.subject_id) return "Khác lớp hoặc môn với bài đã chọn";
    if (selected.length >= 10) return "Tối đa 10 bài một lần";
    return null;
  }

  function describeLesson(lesson: LessonRow) {
    return [gradeName.get(String(lesson.grade_id)), subjectName.get(String(lesson.subject_id))].filter(Boolean).join(" · ");
  }

  async function startAuthoring(body: unknown): Promise<{ jobs: { id: string; topic: string }[] } | null> {
    const response = await fetch("/api/exams/authoring", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      setNotice({ tone: "bad", text: requestErrorText(payload) });
      return null;
    }
    setJobs(payload.jobs.map((job: { id: string; topic: string }) => ({ ...job, state: "running" as const })));
    return payload;
  }

  async function quickExam() {
    if (!anchor) return;
    setBusy(true);
    setNotice(null);
    try {
      // Mỗi bài một chủ đề, tên chủ đề = tên bài: câu AI soạn mang đúng tên này
      // nên bước bốc đề khớp được. Trùng tên thì thêm số để không gộp nhầm hai bài.
      const seen = new Map<string, number>();
      const topics = selectedLessons.map((lesson, index) => {
        const base = lesson.title.trim();
        const count = (seen.get(base) ?? 0) + 1;
        seen.set(base, count);
        return {
          id: `t${index + 1}`,
          name: count === 1 ? base : `${base} (${count})`,
          lessonPlanVersionIds: [lesson.current_version_id],
        };
      });
      const started = await startAuthoring({
        mode: "quick",
        variantCount,
        draft: {
          title: title.trim() || `${ASSESSMENT_TITLE[assessmentType]} — ${describeLesson(anchor)}`,
          gradeId: anchor.grade_id,
          subjectId: anchor.subject_id,
          educationLevel: anchor.education_level_code,
          assessmentType,
          periodsPerYear,
          topics,
        },
      });
      if (!started) return;
      setNotice({
        tone: "ok",
        text: `AI đang soạn câu hỏi cho ${started.jobs.length} bài, xong sẽ tự sinh đề. Có thể rời trang — đề vẫn được tạo.`,
      });
      await loadOutputs();
    } finally {
      setBusy(false);
    }
  }

  async function bankOnly() {
    if (selectedLessons.length === 0) return;
    setBusy(true);
    setNotice(null);
    try {
      const started = await startAuthoring({
        mode: "bank",
        lessonPlanVersionIds: selectedLessons.map((lesson) => lesson.current_version_id),
      });
      if (started) setNotice({ tone: "ok", text: `AI đang soạn câu hỏi cho ${started.jobs.length} bài vào ngân hàng.` });
    } finally {
      setBusy(false);
    }
  }

  async function download(outputId: string) {
    const response = await fetch(`/api/exams/outputs/${outputId}/download`);
    if (!response.ok) {
      setNotice({ tone: "bad", text: "Chưa tải được. Đề có thể vẫn đang sinh." });
      return;
    }
    const payload = await response.json();
    if (payload.url) window.location.href = payload.url;
  }

  const insertedTotal = jobs.reduce((sum, job) => sum + (job.result?.inserted ?? 0), 0);

  return (
    <div className="flex flex-col gap-4">
      {notice ? (
        <p role="status" className={`rounded-xl border px-4 py-2.5 text-sm ${
          notice.tone === "ok" ? "border-soft bg-emerald-50 text-jade-800" : "border-red-200 bg-red-50 text-red-700"
        }`}>{notice.text}</p>
      ) : null}

      <Card className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-ink-900">1. Chọn bài trong kho giáo án</h2>
            <p className="mt-0.5 text-xs text-ink-500">
              AI đọc mục tiêu và nội dung từng bài để soạn câu hỏi mới. Chọn nhiều bài cùng lớp, cùng môn.
            </p>
          </div>
          <label className="sr-only" htmlFor="exam-lesson-search">Tìm bài</label>
          <input
            id="exam-lesson-search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Tìm theo tên bài…"
            className="w-full rounded-lg border border-ink-100 bg-canvas-50 px-2.5 py-1.5 text-sm text-ink-900 sm:w-64"
          />
        </div>

        {lessons === null ? (
          <p className="py-4 text-center text-sm text-ink-500">Đang tải kho giáo án…</p>
        ) : lessons.length === 0 ? (
          <p className="py-4 text-center text-sm text-ink-500">
            {query ? "Không có bài nào khớp." : "Kho giáo án chưa có bài nào đã lưu. Hãy soạn một giáo án trước."}
          </p>
        ) : (
          <ul className="grid max-h-80 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-2">
            {lessons.map((lesson) => {
              const checked = selected.includes(lesson.id);
              const blocked = blockedReason(lesson);
              return (
                <li key={lesson.id}>
                  <label
                    className={`flex items-start gap-2.5 rounded-xl border px-3 py-2 ${
                      checked ? "border-brand-600 bg-brand-50" : "border-ink-100 bg-canvas-50"
                    } ${blocked ? "cursor-not-allowed opacity-50" : "cursor-pointer"}`}
                    title={blocked ?? undefined}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={Boolean(blocked)}
                      onChange={() => toggle(lesson)}
                      className="mt-0.5"
                    />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold text-ink-900">{lesson.title}</span>
                      <span className="block text-xs text-ink-500">{describeLesson(lesson)}</span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card className="flex flex-col gap-3">
        <h2 className="text-sm font-semibold text-ink-900">2. Loại bài kiểm tra</h2>
        <div className="grid gap-2 sm:grid-cols-3">
          {ASSESSMENT_TYPES.map((type) => (
            <button
              key={type.id}
              type="button"
              onClick={() => setAssessmentType(type.id)}
              className={`rounded-xl border px-3 py-2 text-left ${
                assessmentType === type.id ? "border-brand-600 bg-brand-50" : "border-ink-100 bg-canvas-50"
              }`}
            >
              <span className="block text-sm font-semibold text-ink-900">{type.label}</span>
              <span className="block text-xs text-ink-500">{type.hint}</span>
            </button>
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="flex flex-col gap-1 text-xs font-semibold text-ink-700">
            Tên đề (không bắt buộc)
            <input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder={anchor ? `${ASSESSMENT_TITLE[assessmentType]} — ${describeLesson(anchor)}` : ASSESSMENT_TITLE[assessmentType]}
              className="rounded-lg border border-ink-100 bg-canvas-50 px-2.5 py-1.5 text-sm font-normal text-ink-900"
            />
          </label>
          {anchor?.education_level_code !== "primary" ? (
            <label className="flex flex-col gap-1 text-xs font-semibold text-ink-700">
              Số tiết/năm của môn
              <input
                type="number"
                min={1}
                max={400}
                value={periodsPerYear}
                onChange={(event) => setPeriodsPerYear(Number.parseInt(event.target.value, 10) || 140)}
                className="rounded-lg border border-ink-100 bg-canvas-50 px-2.5 py-1.5 text-sm font-normal tabular-nums text-ink-900"
              />
              <span className="font-normal text-ink-500">Quyết định thời lượng làm bài (TT22)</span>
            </label>
          ) : null}
          <label className="flex flex-col gap-1 text-xs font-semibold text-ink-700">
            Số mã đề
            <select
              value={variantCount}
              onChange={(event) => setVariantCount(Number.parseInt(event.target.value, 10))}
              className="rounded-lg border border-ink-100 bg-canvas-50 px-2.5 py-1.5 text-sm font-normal text-ink-900"
            >
              {[1, 2, 4, 8].map((count) => <option key={count} value={count}>{count}</option>)}
            </select>
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-ink-100 pt-3">
          <span className="mr-auto text-xs text-ink-500">
            {selectedLessons.length > 0 ? `Đã chọn ${selectedLessons.length} bài` : "Chưa chọn bài nào"}
          </span>
          <button
            type="button"
            disabled={selectedLessons.length === 0 || busy || authoring}
            onClick={() => void bankOnly()}
            className="rounded-lg border border-ink-100 bg-canvas-50 px-4 py-2 text-sm font-semibold text-ink-700 disabled:opacity-50"
          >
            Chỉ soạn câu hỏi vào ngân hàng
          </button>
          <button
            type="button"
            disabled={selectedLessons.length === 0 || busy || authoring}
            onClick={() => void quickExam()}
            className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            {busy ? "Đang gửi…" : "Tạo đề kiểm tra"}
          </button>
        </div>
      </Card>

      {jobs.length > 0 ? (
        <Card className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-ink-900">AI soạn câu hỏi</h2>
            {!authoring ? (
              <button type="button" onClick={onOpenBank} className="text-sm font-semibold text-brand-700 underline">
                Xem {insertedTotal} câu mới trong ngân hàng
              </button>
            ) : null}
          </div>
          <ul className="flex flex-col gap-1.5">
            {jobs.map((job) => (
              <li key={job.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-ink-100 px-3 py-2">
                <span className="min-w-0 flex-1 truncate text-sm text-ink-900">{job.topic}</span>
                <span className={`text-xs font-semibold ${
                  job.state === "failed" || job.state === "missing" ? "text-red-700"
                    : job.state === "completed" ? "text-jade-800" : "text-brand-700"
                }`}>
                  {job.state === "running"
                    ? "Đang soạn…"
                    : job.state === "completed"
                      ? `Thêm ${job.result?.inserted ?? 0} câu${(job.result?.duplicates ?? 0) > 0 ? ` · bỏ ${job.result?.duplicates} câu trùng` : ""}`
                      : AUTHOR_ERROR[job.errorCode ?? job.state] ?? AUTHOR_ERROR.authoring_failed}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {outputs.length > 0 ? (
        <Card className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold text-ink-900">Đề đã tạo gần đây</h2>
          {outputs.map((output) => (
            <div key={output.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-ink-100 px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-ink-900">
                  {output.content?.title ?? "Đề kiểm tra"} · {output.variant_count} mã đề
                </p>
                <p className="text-xs text-ink-500">
                  {output.status === "ready"
                    ? `Tổng ${formatPoints(output.content?.totalPoints ?? 0)} điểm`
                      + ((output.content?.shortages?.length ?? 0) > 0
                        ? ` · còn thiếu câu ở ${output.content?.shortages?.length} ô ma trận (xem bản đặc tả)`
                        : " · đủ ma trận")
                    : output.status === "failed"
                      ? OUTPUT_ERROR[output.error_code ?? ""] ?? "Sinh đề thất bại."
                      : "Đang chờ AI soạn xong rồi sinh đề…"}
                </p>
              </div>
              {output.status === "ready" ? (
                <button
                  type="button"
                  onClick={() => void download(output.id)}
                  className="rounded-lg border border-gold bg-gold-100 px-3 py-1.5 text-sm font-semibold text-gold-800"
                >
                  Tải đề + đáp án (.zip)
                </button>
              ) : (
                <span className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                  output.status === "failed"
                    ? "border-red-200 bg-red-50 text-red-700"
                    : "border-brand-200 bg-brand-50 text-brand-700"
                }`}>
                  {output.status === "failed" ? "Thất bại" : "Đang tạo"}
                </span>
              )}
            </div>
          ))}
        </Card>
      ) : null}
    </div>
  );
}

function requestErrorText(payload: { error?: unknown; issues?: string[] }): string {
  // Lỗi gói cước trả về object { code, message } với lời nhắn tiếng Việt sẵn.
  if (payload.error && typeof payload.error === "object" && "message" in payload.error) {
    return `${String((payload.error as { message: unknown }).message)} Xem gói tại Cài đặt → Gói cước.`;
  }
  if (payload.error === "lesson_not_owned") return "Có bài không thuộc tài khoản của bạn.";
  if (payload.error === "queue_unavailable") return "Hệ thống đang bận. Thử lại sau ít phút.";
  if (payload.error === "invalid_blueprint" || payload.error === "invalid_draft") {
    return `Chưa dựng được ma trận: ${(payload.issues ?? []).slice(0, 2).join("; ")}`;
  }
  return "Không gửi được yêu cầu. Thử lại.";
}

/** Điểm viết kiểu Việt Nam: 0,25 chứ không phải 0.25. */
function formatPoints(value: number): string {
  return (Math.round(value * 100) / 100).toString().replace(".", ",");
}
