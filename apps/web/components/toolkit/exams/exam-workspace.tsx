"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Card } from "../../ui/card.js";
import { sortCognitiveLevels } from "../../../lib/exams/paper-input.js";
import { ExamMatrixPanel, type CatalogOption } from "./exam-matrix-panel.js";
import { ExamLessonPanel } from "./exam-lesson-panel.js";

/**
 * Màn "Đề kiểm tra": tạo đề theo kho giáo án, tải đề lên, ngân hàng câu hỏi,
 * ma trận & sinh đề — bốn việc trong MỘT mục sidebar.
 *
 * Ngân hàng là điểm hội tụ: câu AI soạn từ giáo án và câu bóc từ đề tải lên đều
 * vào cùng một ngân hàng, và ma trận bốc từ đó. Không tab nào là ngõ cụt.
 */

const LEVEL_LABEL: Record<string, string> = {
  M1: "Mức 1 — Nhận biết",
  M2: "Mức 2 — Kết nối",
  M3: "Mức 3 — Vận dụng",
  NB: "Nhận biết",
  TH: "Thông hiểu",
  VD: "Vận dụng",
  VDC: "Vận dụng cao",
};

const FORMAT_LABEL: Record<string, string> = {
  multiple_choice: "Trắc nghiệm",
  true_false_group: "Đúng/Sai 4 ý",
  short_answer: "Trả lời ngắn",
  essay: "Tự luận",
};

const PAPER_STATUS: Record<string, { label: string; tone: PillTone }> = {
  pending: { label: "Đang chờ", tone: "idle" },
  processing: { label: "Đang bóc câu hỏi", tone: "busy" },
  ready: { label: "Sẵn sàng", tone: "ok" },
  failed: { label: "Bóc thất bại", tone: "bad" },
};

/** Lý do hỏng viết bằng tiếng người, kèm việc giáo viên làm tiếp được. */
const ERROR_MESSAGE: Record<string, string> = {
  image_needs_ocr: "Ảnh chụp đề chưa bóc tự động được. Hãy tải bản PDF hoặc Word của đề.",
  no_text_layer: "Tệp không có lớp chữ (PDF scan). Hãy tải bản PDF gốc hoặc bản Word.",
  no_valid_question: "Không đọc ra câu hỏi nào hợp lệ. Kiểm tra lại xem tệp có đúng là đề kiểm tra không.",
  invalid_model_output: "AI trả về dữ liệu không hợp lệ. Tải lại tệp để thử lần nữa.",
  ai_call_failed: "Không gọi được AI. Thử lại sau ít phút.",
  unsupported_mime: "Loại tệp này chưa đọc được.",
  extraction_failed: "Bóc đề thất bại. Thử lại, nếu vẫn hỏng hãy báo hỗ trợ.",
};

type PillTone = "ok" | "busy" | "bad" | "idle";

interface PaperRow {
  id: string;
  filename: string;
  status: string;
  size_bytes: number;
  page_count: number | null;
  extracted_question_count: number;
  skipped_duplicate_count: number;
  error_code: string | null;
}

interface QuestionRow {
  id: string;
  topic: string;
  cognitive_level: string;
  format: string;
  points: number;
  source_page: number | null;
  review_status: string;
  body: {
    prompt?: string;
    choices?: string[];
    correctChoiceIndex?: number;
    statements?: { text: string; isTrue: boolean }[];
    acceptedAnswers?: string[];
    gradingSteps?: { text: string; points: number }[];
    provenance?: { kind?: string };
  };
}

interface CoverageRow {
  topic: string;
  cognitiveLevel: string;
  format: string;
  count: number;
}

export function ExamWorkspace({
  grades = [],
  subjects = [],
}: {
  grades?: CatalogOption[];
  subjects?: CatalogOption[];
}) {
  const [tab, setTab] = useState<"generate" | "papers" | "bank" | "matrix">("generate");
  const [papers, setPapers] = useState<PaperRow[]>([]);
  const [questions, setQuestions] = useState<QuestionRow[]>([]);
  const [coverage, setCoverage] = useState<CoverageRow[]>([]);
  const [reviewFilter, setReviewFilter] = useState<"needs_review" | "all">("needs_review");
  const [uploading, setUploading] = useState(false);
  const [notice, setNotice] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const loadPapers = useCallback(async () => {
    const response = await fetch("/api/exams/papers");
    if (!response.ok) return;
    const payload = await response.json();
    setPapers(payload.items ?? []);
  }, []);

  const loadQuestions = useCallback(async (filter: string) => {
    const response = await fetch(`/api/exams/questions?reviewStatus=${filter}`);
    if (!response.ok) return;
    const payload = await response.json();
    setQuestions(payload.items ?? []);
    setCoverage(payload.coverage ?? []);
  }, []);

  useEffect(() => { void loadPapers(); }, [loadPapers]);
  const refreshBank = useCallback(() => { void loadQuestions(reviewFilter); }, [loadQuestions, reviewFilter]);
  useEffect(() => { void loadQuestions(reviewFilter); }, [loadQuestions, reviewFilter]);

  // Bóc đề chạy ở worker nên trang phải tự hỏi lại. Chỉ hỏi khi còn đề đang
  // chạy — hết việc thì dừng, không để một tab mở cả ngày gõ liên tục vào API.
  const hasRunningPaper = papers.some((paper) => paper.status === "pending" || paper.status === "processing");
  useEffect(() => {
    if (!hasRunningPaper) return undefined;
    const timer = setInterval(() => {
      void loadPapers();
      void loadQuestions(reviewFilter);
    }, 4000);
    return () => clearInterval(timer);
  }, [hasRunningPaper, loadPapers, loadQuestions, reviewFilter]);

  async function upload(file: File) {
    setUploading(true);
    setNotice(null);
    try {
      const form = new FormData();
      form.append("file", file);
      const response = await fetch("/api/exams/papers", { method: "POST", body: form });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok && response.status !== 202) {
        setNotice({ tone: "bad", text: uploadErrorText(payload.error, payload.maxBytes) });
        return;
      }
      setNotice(
        payload.warning === "queue_unavailable"
          ? { tone: "bad", text: "Đã tải tệp lên nhưng chưa xếp được hàng đợi. Tải lại trang sau ít phút." }
          : { tone: "ok", text: `Đã tải lên “${file.name}”. Đang bóc câu hỏi…` },
      );
      await loadPapers();
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  async function patchQuestion(id: string, patch: Record<string, string>) {
    const response = await fetch(`/api/exams/questions/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(patch),
    });
    if (!response.ok) {
      setNotice({ tone: "bad", text: "Không lưu được thay đổi. Thử lại." });
      return;
    }
    await loadQuestions(reviewFilter);
  }

  const topics = useMemo(
    () => [...new Set(coverage.map((row) => row.topic))].sort((left, right) => left.localeCompare(right, "vi")),
    [coverage],
  );
  const levels = useMemo(
    () => sortCognitiveLevels([...new Set(coverage.map((row) => row.cognitiveLevel))]),
    [coverage],
  );
  const needsReviewCount = questions.filter((question) => question.review_status === "needs_review").length;

  return (
    <div className="flex flex-col gap-5">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight text-ink-900">Đề kiểm tra</h1>
        <p className="mt-1 max-w-2xl text-sm text-ink-700">
          AI soạn câu hỏi từ các bài trong kho giáo án, hoặc bóc câu hỏi từ đề bạn tải lên. Mọi câu
          vào chung một ngân hàng, gắn chủ đề và mức độ theo khung của cấp học, rồi bốc ra đề theo ma trận.
        </p>
      </header>

      {notice ? (
        <p
          role="status"
          className={`rounded-xl border px-4 py-2.5 text-sm ${
            notice.tone === "ok" ? "border-soft bg-emerald-50 text-jade-800" : "border-red-200 bg-red-50 text-red-700"
          }`}
        >
          {notice.text}
        </p>
      ) : null}

      {/*
        Thanh chọn dạng nút chứ không phải gạch chân: bốn mục này là bốn việc
        khác hẳn nhau, mà gạch chân mảnh dưới chữ xám đọc ra như chú thích nên
        giáo viên không nhận ra là bấm được. Nền lõm + mục đang chọn tô đặc làm
        chỗ đang đứng nổi lên ngay từ cái nhìn đầu tiên.
      */}
      <nav
        className="inline-flex w-full flex-wrap gap-1 rounded-xl border border-soft bg-canvas-200 p-1"
        aria-label="Phần"
      >
        {([
          ["generate", "Tạo đề theo kho giáo án", null],
          ["papers", "Tải lên đề kiểm tra", papers.length],
          ["bank", "Ngân hàng câu hỏi", questions.length],
          ["matrix", "Ma trận & sinh đề", null],
        ] as const).map(([key, label, count]) => {
          const active = tab === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              aria-current={active}
              className={`flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-semibold transition ${
                active
                  ? "bg-brand-600 text-white shadow-sm"
                  : "text-ink-700 hover:bg-canvas-50 hover:text-ink-900"
              }`}
            >
              {label}
              {typeof count === "number" ? (
                <span
                  className={`rounded-full px-1.5 py-0.5 text-xs tabular-nums ${
                    // Số đếm phải đọc được trên cả nền xanh đặc lẫn nền kem, nên
                    // đổi cả nền lẫn chữ chứ không chỉ giảm độ mờ.
                    active ? "bg-white text-brand-700" : "bg-canvas-50 text-ink-700"
                  }`}
                >
                  {count}
                </span>
              ) : null}
            </button>
          );
        })}
      </nav>

      {tab === "generate" ? (
        <ExamLessonPanel
          grades={grades}
          subjects={subjects}
          onBankChanged={refreshBank}
          onOpenBank={() => { setReviewFilter("all"); setTab("bank"); }}
        />
      ) : tab === "matrix" ? (
        <ExamMatrixPanel
          topics={topics}
          grades={grades}
          subjects={subjects}
          hasReferencePaper={papers.some((paper) => paper.status === "ready")}
        />
      ) : tab === "papers" ? (
        <div className="flex flex-col gap-4">
          <Card className="flex flex-col gap-3">
            <label
              htmlFor="exam-paper-file"
              className="flex cursor-pointer flex-col items-center gap-1 rounded-xl border-2 border-dashed border-gold bg-gold-100 px-4 py-8 text-center"
            >
              <span className="text-xl" aria-hidden="true">⇪</span>
              <span className="text-sm font-semibold text-ink-900">
                {uploading ? "Đang tải lên…" : "Chọn tệp đề kiểm tra"}
              </span>
              <span className="text-xs text-ink-500">PDF hoặc Word, tối đa 20 MB</span>
            </label>
            <input
              ref={fileInput}
              id="exam-paper-file"
              type="file"
              className="sr-only"
              accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              disabled={uploading}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void upload(file);
              }}
            />
            <p className="text-xs text-ink-500">
              Đề bạn tải lên chỉ mình bạn thấy. Xoá đề thì mọi câu hỏi bóc ra từ đề đó cũng mất theo.
              Ảnh chụp đề và PDF scan chưa đọc được tự động.
            </p>
          </Card>

          {papers.length === 0 ? (
            <Card>
              <p className="py-6 text-center text-sm text-ink-500">Chưa có đề nào. Tải đề đầu tiên lên phía trên.</p>
            </Card>
          ) : (
            <ul className="flex flex-col gap-2">
              {papers.map((paper) => {
                const status = PAPER_STATUS[paper.status] ?? { label: paper.status, tone: "idle" as PillTone };
                return (
                  <li key={paper.id}>
                    <Card className="flex flex-wrap items-center gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-ink-900">{paper.filename}</p>
                        <p className="mt-0.5 text-xs text-ink-500">
                          {paper.status === "ready"
                            ? `Đã bóc ${paper.extracted_question_count} câu${
                              paper.skipped_duplicate_count > 0 ? ` · bỏ ${paper.skipped_duplicate_count} câu trùng` : ""
                            }${paper.page_count ? ` · ${paper.page_count} trang` : ""}`
                            : paper.error_code
                              ? ERROR_MESSAGE[paper.error_code] ?? paper.error_code
                              : `${Math.round(paper.size_bytes / 1024)} KB`}
                        </p>
                      </div>
                      <StatusPill tone={status.tone}>{status.label}</StatusPill>
                    </Card>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <Card className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <label htmlFor="exam-review-filter" className="text-xs font-semibold text-ink-700">Hiển thị</label>
              <select
                id="exam-review-filter"
                value={reviewFilter}
                onChange={(event) => setReviewFilter(event.target.value as "needs_review" | "all")}
                className="rounded-lg border border-ink-100 bg-canvas-50 px-2.5 py-1.5 text-sm text-ink-900"
              >
                <option value="needs_review">Cần xác nhận</option>
                <option value="all">Tất cả</option>
              </select>
            </div>
            <p className="text-xs text-ink-500">
              {needsReviewCount > 0
                ? `${needsReviewCount} câu chờ bạn xác nhận nhãn.`
                : "Đã soát hết. Ngân hàng sẵn sàng cho bước lập ma trận."}
            </p>
          </Card>

          {coverage.length > 0 ? (
            <Card>
              <h2 className="text-sm font-semibold text-ink-900">Độ phủ ngân hàng</h2>
              <p className="mt-0.5 text-xs text-ink-500">Ô số 0 là ô mà bước bốc đề ngẫu nhiên sẽ không lấp được.</p>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[420px] border-collapse text-sm">
                  <thead>
                    <tr>
                      <th className="border-b border-soft px-2 py-1.5 text-left text-xs font-semibold uppercase tracking-wide text-ink-500">
                        Chủ đề
                      </th>
                      {levels.map((level) => (
                        <th
                          key={level}
                          className="border-b border-soft px-2 py-1.5 text-center text-xs font-semibold uppercase tracking-wide text-ink-500"
                        >
                          {level}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {topics.map((topic) => (
                      <tr key={topic}>
                        <td className="border-b border-ink-100 px-2 py-1.5 text-ink-900">{topic}</td>
                        {levels.map((level) => {
                          const count = coverage
                            .filter((row) => row.topic === topic && row.cognitiveLevel === level)
                            .reduce((sum, row) => sum + row.count, 0);
                          return (
                            <td
                              key={level}
                              className={`border-b border-ink-100 px-2 py-1.5 text-center tabular-nums ${
                                count === 0 ? "font-semibold text-red-600" : "text-ink-700"
                              }`}
                            >
                              {count}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          ) : null}

          {questions.length === 0 ? (
            <Card>
              <p className="py-6 text-center text-sm text-ink-500">
                {reviewFilter === "needs_review"
                  ? "Không còn câu nào chờ xác nhận."
                  : "Ngân hàng chưa có câu hỏi nào. Cho AI soạn từ kho giáo án hoặc tải một đề lên."}
              </p>
            </Card>
          ) : (
            <ul className="flex flex-col gap-2">
              {questions.map((question) => (
                <li key={question.id}>
                  <QuestionCard question={question} onPatch={(patch) => void patchQuestion(question.id, patch)} />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function QuestionCard({
  question,
  onPatch,
}: {
  question: QuestionRow;
  onPatch: (patch: Record<string, string>) => void;
}) {
  const [topic, setTopic] = useState(question.topic);
  const [level, setLevel] = useState(question.cognitive_level);
  const pending = question.review_status === "needs_review";
  const dirty = topic !== question.topic || level !== question.cognitive_level;

  return (
    <Card className={pending ? "border-gold bg-gold-100" : ""}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-ink-500">
          {FORMAT_LABEL[question.format] ?? question.format} · {formatPoints(question.points)} điểm
        </span>
        <span className="rounded-full border border-soft bg-canvas-200 px-2 py-0.5 text-xs font-semibold text-ink-700">
          {question.body.provenance?.kind === "ai_authored" ? "AI soạn từ giáo án" : "Từ đề tải lên"}
        </span>
        {question.source_page ? <span className="text-xs text-ink-500">trang {question.source_page}</span> : null}
        {pending ? <StatusPill tone="busy">Cần xác nhận</StatusPill> : <StatusPill tone="ok">Đã soát</StatusPill>}
      </div>

      <p className="mt-2 text-sm text-ink-900">{question.body.prompt}</p>

      {question.body.choices ? (
        <ol className="mt-2 grid gap-1 text-sm text-ink-700 sm:grid-cols-2">
          {question.body.choices.map((choice, index) => (
            <li key={choice} className={index === question.body.correctChoiceIndex ? "font-semibold text-jade-700" : ""}>
              {"ABCDEF"[index]}. {choice}
            </li>
          ))}
        </ol>
      ) : null}

      {question.body.statements ? (
        <ol className="mt-2 grid gap-1 text-sm text-ink-700">
          {question.body.statements.map((statement, index) => (
            <li key={statement.text}>
              {"abcd"[index]}) {statement.text} —{" "}
              <span className="font-semibold text-jade-700">{statement.isTrue ? "Đúng" : "Sai"}</span>
            </li>
          ))}
        </ol>
      ) : null}

      {question.body.acceptedAnswers ? (
        <p className="mt-2 text-sm font-semibold text-jade-700">
          Đáp án: {question.body.acceptedAnswers.join(" hoặc ")}
        </p>
      ) : null}

      {question.body.gradingSteps ? (
        <ul className="mt-2 flex flex-col gap-0.5 text-sm text-jade-700">
          {question.body.gradingSteps.map((step) => (
            <li key={step.text}>{step.text} ({formatPoints(step.points)} điểm)</li>
          ))}
        </ul>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor={`topic-${question.id}`}>Chủ đề</label>
        <input
          id={`topic-${question.id}`}
          value={topic}
          onChange={(event) => setTopic(event.target.value)}
          className="min-w-[180px] flex-1 rounded-lg border border-ink-100 bg-canvas-50 px-2.5 py-1.5 text-sm text-ink-900"
        />
        <label className="sr-only" htmlFor={`level-${question.id}`}>Mức độ</label>
        <select
          id={`level-${question.id}`}
          value={level}
          onChange={(event) => setLevel(event.target.value)}
          className="rounded-lg border border-ink-100 bg-canvas-50 px-2.5 py-1.5 text-sm text-ink-900"
        >
          {Object.entries(LEVEL_LABEL).map(([code, label]) => (
            <option key={code} value={code}>{label}</option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => {
            const patch: Record<string, string> = { reviewStatus: "approved" };
            if (topic !== question.topic) patch.topic = topic.trim();
            if (level !== question.cognitive_level) patch.cognitiveLevel = level;
            onPatch(patch);
          }}
          className="rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-semibold text-white"
        >
          {dirty ? "Lưu và xác nhận" : "Xác nhận"}
        </button>
        <button
          type="button"
          onClick={() => onPatch({ reviewStatus: "rejected" })}
          className="rounded-lg border border-ink-100 px-3 py-1.5 text-sm font-semibold text-ink-700"
        >
          Bỏ câu này
        </button>
      </div>
    </Card>
  );
}

function StatusPill({ tone, children }: { tone: PillTone; children: ReactNode }) {
  const styles = {
    ok: "border-soft bg-emerald-50 text-jade-800",
    busy: "border-brand-200 bg-brand-50 text-brand-700",
    bad: "border-red-200 bg-red-50 text-red-700",
    idle: "border-soft bg-canvas-200 text-ink-700",
  }[tone];
  return (
    <span className={`inline-flex shrink-0 items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${styles}`}>
      {children}
    </span>
  );
}

/** Điểm viết kiểu Việt Nam: 0,25 chứ không phải 0.25. */
function formatPoints(value: number): string {
  return Number(value).toString().replace(".", ",");
}

function uploadErrorText(code: unknown, maxBytes: unknown): string {
  // Lỗi gói cước trả về object { code, message } có sẵn lời nhắn tiếng Việt.
  if (code && typeof code === "object" && "message" in code) return String((code as { message: unknown }).message);
  if (code === "unsupported_type") return "Chỉ nhận tệp PDF hoặc Word.";
  if (code === "file_too_large") {
    const limit = typeof maxBytes === "number" ? Math.round(maxBytes / 1024 / 1024) : 20;
    return `Tệp vượt quá ${limit} MB.`;
  }
  if (code === "empty_file") return "Tệp rỗng.";
  if (code === "storage_upload_failed") return "Không lưu được tệp. Thử lại sau ít phút.";
  return "Tải lên thất bại. Thử lại.";
}
