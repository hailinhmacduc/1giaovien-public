"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Card } from "../../ui/card.js";
import { sortCognitiveLevels } from "../../../lib/exams/paper-input.js";

/**
 * Ma trận đề và sinh đề.
 *
 * Ma trận đứng TRÊN mọi chế độ sinh đề: bốc ngẫu nhiên hay rút thăm nguyên một
 * đề thì cũng phải lấp đúng từng ô. Vì vậy màn này bắt lập ma trận trước rồi mới
 * mở phần sinh đề — không có đường tắt bỏ qua ma trận.
 *
 * Mỗi lần sinh là một lượt mới, và các lượt cũ được giữ lại: giáo viên in lại
 * đúng đề đã phát cho lớp được, thay vì sinh đè lên và mất bản đã dùng.
 */

const LEVEL_LABEL: Record<string, string> = {
  M1: "Mức 1", M2: "Mức 2", M3: "Mức 3",
  NB: "Nhận biết", TH: "Thông hiểu", VD: "Vận dụng", VDC: "Vận dụng cao",
};

const FORMAT_LABEL: Record<string, string> = {
  multiple_choice: "Trắc nghiệm",
  true_false_group: "Đúng/Sai 4 ý",
  short_answer: "Trả lời ngắn",
  essay: "Tự luận",
};

const ASSESSMENT_TYPES = [
  { id: "regular", label: "Thường xuyên", hint: "Bài 15 phút, không bắt buộc ma trận" },
  { id: "midterm", label: "Giữa học kỳ", hint: "Bắt buộc ma trận + bản đặc tả" },
  { id: "final", label: "Cuối học kỳ", hint: "Bắt buộc ma trận + bản đặc tả" },
] as const;

const GENERATION_MODES = [
  { id: "bank_random", label: "Bốc ngẫu nhiên từ ngân hàng", hint: "Câu AI soạn từ giáo án và câu từ đề tải lên. Không tốn lượt AI.", available: true },
  { id: "whole_paper", label: "Bốc nguyên một đề đã tải lên", hint: "Rút thăm trọn một đề tham khảo.", available: true },
  { id: "ai_rewrite", label: "AI ghép và viết lại theo ma trận", hint: "Chưa hỗ trợ trong bản này.", available: false },
] as const;

const OUTPUT_ERROR: Record<string, string> = {
  empty_question_bank: "Ngân hàng chưa có câu nào dùng được. Cho AI soạn từ kho giáo án hoặc tải đề lên trước.",
  no_reference_paper: "Ma trận chưa gắn đề tham khảo nào để rút thăm.",
  invalid_blueprint: "Ma trận không hợp lệ. Hãy dựng lại.",
  mode_not_available: "Chế độ này chưa hỗ trợ trong bản hiện tại.",
  storage_upload_failed: "Không lưu được tệp kết quả. Thử lại sau ít phút.",
  generation_failed: "Sinh đề thất bại. Thử lại, nếu vẫn hỏng hãy báo hỗ trợ.",
  blueprint_scope_mismatch: "Ma trận không thuộc về bạn.",
};

const GENERATING_NOTICE = "Đang sinh đề…";

export interface CatalogOption { id: string | number; name_vi: string }

interface BlueprintCell {
  topicId: string;
  cognitiveLevel: string;
  format: string;
  questionCount: number;
  pointsPerQuestion: number;
}

interface BlueprintContent {
  title: string;
  durationMinutes: number;
  totalPoints: number;
  topics: { id: string; name: string }[];
  cells: BlueprintCell[];
}

interface BlueprintRow { id: string; title: string; content: BlueprintContent }

interface OutputRow {
  id: string;
  status: string;
  generation_mode: string;
  variant_count: number;
  error_code: string | null;
  content: {
    totalPoints?: number;
    shortages?: { topicId: string; cognitiveLevel: string; needed: number; available: number }[];
  } | null;
}

export function ExamMatrixPanel({
  topics,
  grades,
  subjects,
  hasReferencePaper,
}: {
  topics: string[];
  grades: CatalogOption[];
  subjects: CatalogOption[];
  hasReferencePaper: boolean;
}) {
  const [title, setTitle] = useState("Đề kiểm tra giữa học kỳ I");
  const [gradeId, setGradeId] = useState("");
  const [subjectId, setSubjectId] = useState("");
  const [assessmentType, setAssessmentType] = useState<string>("midterm");
  const [periodsPerYear, setPeriodsPerYear] = useState(140);
  const [chosenTopics, setChosenTopics] = useState<string[]>([]);
  const [blueprint, setBlueprint] = useState<BlueprintRow | null>(null);
  const [outputs, setOutputs] = useState<OutputRow[]>([]);
  const [mode, setMode] = useState<string>("bank_random");
  const [variantCount, setVariantCount] = useState(1);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);

  // Chủ đề mặc định bám theo ngân hàng: giáo viên vừa soát xong câu hỏi thì danh
  // sách này chính là thứ đang có trong đầu họ.
  useEffect(() => { setChosenTopics((current) => (current.length === 0 ? topics : current)); }, [topics]);

  const educationLevel = useMemo(() => {
    const number = Number.parseInt(gradeId, 10);
    if (!Number.isFinite(number)) return "lower_secondary";
    if (number <= 5) return "primary";
    return number <= 9 ? "lower_secondary" : "upper_secondary";
  }, [gradeId]);

  const loadOutputs = useCallback(async (blueprintId: string) => {
    const response = await fetch(`/api/exams/outputs?blueprintId=${blueprintId}`);
    if (!response.ok) return;
    const payload = await response.json();
    setOutputs(payload.items ?? []);
  }, []);

  // Sinh đề chạy ở worker nên phải hỏi lại; chỉ hỏi khi còn lượt đang chạy.
  const running = outputs.some((output) => output.status === "queued" || output.status === "processing");
  useEffect(() => {
    if (!running || !blueprint) return undefined;
    const timer = setInterval(() => { void loadOutputs(blueprint.id); }, 3000);
    return () => clearInterval(timer);
  }, [running, blueprint, loadOutputs]);

  // Dọn dòng "Đang sinh đề…" khi đã xong. Không dọn thì thông báo mâu thuẫn với
  // thẻ kết quả ngay bên dưới, và giáo viên không biết tin cái nào.
  useEffect(() => {
    if (!running) setNotice((current) => (current?.text === GENERATING_NOTICE ? null : current));
  }, [running]);

  async function buildMatrix() {
    setBusy(true);
    setNotice(null);
    try {
      const response = await fetch("/api/exams/blueprints", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title,
          gradeId: Number.parseInt(gradeId, 10),
          subjectId,
          educationLevel,
          assessmentType,
          periodsPerYear,
          topics: chosenTopics.map((name, index) => ({ id: `t${index + 1}`, name })),
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        setNotice({ tone: "bad", text: blueprintErrorText(payload) });
        return;
      }
      setBlueprint(payload.item);
      setOutputs([]);
      setNotice({ tone: "ok", text: "Đã dựng ma trận. Kiểm lại số câu từng ô rồi sinh đề." });
    } finally {
      setBusy(false);
    }
  }

  async function generate() {
    if (!blueprint) return;
    setBusy(true);
    setNotice(null);
    try {
      const response = await fetch("/api/exams/outputs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          blueprintId: blueprint.id,
          generationMode: mode,
          variantCount,
          shuffleQuestions: true,
          shuffleChoices: true,
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok && response.status !== 202) {
        setNotice({ tone: "bad", text: OUTPUT_ERROR[payload.error] ?? "Không sinh được đề. Thử lại." });
        return;
      }
      setNotice({ tone: "ok", text: GENERATING_NOTICE });
      await loadOutputs(blueprint.id);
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

  const canBuild = chosenTopics.length > 0 && gradeId !== "" && subjectId !== "" && title.trim().length > 0;
  const levels = blueprint
    ? sortCognitiveLevels([...new Set(blueprint.content.cells.map((cell) => cell.cognitiveLevel))])
    : [];

  return (
    <div className="flex flex-col gap-4">
      {notice ? (
        <p role="status" className={`rounded-xl border px-4 py-2.5 text-sm ${
          notice.tone === "ok" ? "border-soft bg-emerald-50 text-jade-800" : "border-red-200 bg-red-50 text-red-700"
        }`}>{notice.text}</p>
      ) : null}

      <Card className="flex flex-col gap-4">
        <div>
          <h2 className="text-sm font-semibold text-ink-900">Thiết lập bài kiểm tra</h2>
          <p className="mt-0.5 text-xs text-ink-500">
            Loại bài quyết định khung mức độ và thời lượng, lấy theo thông tư đang áp dụng cho cấp học của lớp.
          </p>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="flex flex-col gap-1 text-xs font-semibold text-ink-700">
            Tên đề
            <input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              className="rounded-lg border border-ink-100 bg-canvas-50 px-2.5 py-1.5 text-sm font-normal text-ink-900"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs font-semibold text-ink-700">
            Lớp
            <select
              value={gradeId}
              onChange={(event) => setGradeId(event.target.value)}
              className="rounded-lg border border-ink-100 bg-canvas-50 px-2.5 py-1.5 text-sm font-normal text-ink-900"
            >
              <option value="">— Chọn lớp —</option>
              {grades.map((grade) => <option key={grade.id} value={String(grade.id)}>{grade.name_vi}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs font-semibold text-ink-700">
            Môn học
            <select
              value={subjectId}
              onChange={(event) => setSubjectId(event.target.value)}
              className="rounded-lg border border-ink-100 bg-canvas-50 px-2.5 py-1.5 text-sm font-normal text-ink-900"
            >
              <option value="">— Chọn môn —</option>
              {subjects.map((subject) => <option key={subject.id} value={String(subject.id)}>{subject.name_vi}</option>)}
            </select>
          </label>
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
            <span className="font-normal text-ink-500">Trên 70 tiết thì bài định kỳ làm 60–90 phút</span>
          </label>
        </div>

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
      </Card>

      <Card className="flex flex-col gap-3">
        <div>
          <h2 className="text-sm font-semibold text-ink-900">Chủ đề đưa vào đề</h2>
          <p className="mt-0.5 text-xs text-ink-500">Lấy từ các chủ đề đang có trong ngân hàng câu hỏi của bạn.</p>
        </div>
        {topics.length === 0 ? (
          <p className="py-4 text-center text-sm text-ink-500">
            Ngân hàng chưa có chủ đề nào. Hãy cho AI soạn câu hỏi ở tab &ldquo;Tạo đề theo kho giáo án&rdquo; hoặc tải một đề lên trước.
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {topics.map((topic) => {
              const chosen = chosenTopics.includes(topic);
              return (
                <button
                  key={topic}
                  type="button"
                  onClick={() => setChosenTopics((current) =>
                    chosen ? current.filter((item) => item !== topic) : [...current, topic])}
                  className={`rounded-full border px-3 py-1.5 text-sm ${
                    chosen ? "border-brand-600 bg-brand-50 font-semibold text-brand-700" : "border-ink-100 text-ink-700"
                  }`}
                >
                  {topic}
                </button>
              );
            })}
          </div>
        )}
        <div className="flex justify-end">
          <button
            type="button"
            disabled={!canBuild || busy}
            onClick={() => void buildMatrix()}
            className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            {busy ? "Đang dựng…" : "Dựng ma trận mẫu chuẩn"}
          </button>
        </div>
      </Card>

      {blueprint ? (
        <>
          <Card>
            <h2 className="text-sm font-semibold text-ink-900">Ma trận đề</h2>
            <p className="mt-0.5 text-xs text-ink-500">
              {blueprint.content.durationMinutes} phút · tổng {formatPoints(blueprint.content.totalPoints)} điểm
            </p>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[520px] border-collapse text-sm">
                <thead>
                  <tr>
                    <th className="border-b border-soft px-2 py-1.5 text-left text-xs font-semibold uppercase tracking-wide text-ink-500">Chủ đề</th>
                    {levels.map((level) => (
                      <th key={level} className="border-b border-soft px-2 py-1.5 text-center text-xs font-semibold uppercase tracking-wide text-ink-500">
                        {LEVEL_LABEL[level] ?? level}
                      </th>
                    ))}
                    <th className="border-b border-soft px-2 py-1.5 text-center text-xs font-semibold uppercase tracking-wide text-ink-500">Điểm</th>
                  </tr>
                </thead>
                <tbody>
                  {blueprint.content.topics.map((topic) => {
                    const topicPoints = blueprint.content.cells
                      .filter((cell) => cell.topicId === topic.id)
                      .reduce((sum, cell) => sum + cell.questionCount * cell.pointsPerQuestion, 0);
                    return (
                      <tr key={topic.id}>
                        <td className="border-b border-ink-100 px-2 py-1.5 text-ink-900">{topic.name}</td>
                        {levels.map((level) => {
                          const cells = blueprint.content.cells.filter(
                            (cell) => cell.topicId === topic.id && cell.cognitiveLevel === level);
                          if (cells.length === 0) {
                            return <td key={level} className="border-b border-ink-100 px-2 py-1.5 text-center text-ink-300">—</td>;
                          }
                          const count = cells.reduce((sum, cell) => sum + cell.questionCount, 0);
                          const points = cells.reduce((sum, cell) => sum + cell.questionCount * cell.pointsPerQuestion, 0);
                          return (
                            <td key={level} className="border-b border-ink-100 px-2 py-1.5 text-center tabular-nums text-ink-700">
                              {count} câu
                              <span className="block text-xs text-ink-500">
                                {formatPoints(points)}đ · {FORMAT_LABEL[cells[0]!.format] ?? cells[0]!.format}
                              </span>
                            </td>
                          );
                        })}
                        <td className="border-b border-ink-100 px-2 py-1.5 text-center font-semibold tabular-nums text-ink-900">
                          {formatPoints(topicPoints)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>

          <Card className="flex flex-col gap-3">
            <h2 className="text-sm font-semibold text-ink-900">Sinh đề</h2>
            <div className="grid gap-2 sm:grid-cols-2">
              {GENERATION_MODES.map((option) => {
                const blocked = !option.available || (option.id === "whole_paper" && !hasReferencePaper);
                return (
                  <button
                    key={option.id}
                    type="button"
                    disabled={blocked}
                    onClick={() => setMode(option.id)}
                    className={`rounded-xl border px-3 py-2 text-left disabled:opacity-50 ${
                      mode === option.id && !blocked ? "border-brand-600 bg-brand-50" : "border-ink-100 bg-canvas-50"
                    }`}
                  >
                    <span className="block text-sm font-semibold text-ink-900">{option.label}</span>
                    <span className="block text-xs text-ink-500">
                      {option.id === "whole_paper" && !hasReferencePaper
                        ? "Cần ít nhất một đề tham khảo đã tải lên."
                        : option.hint}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 text-xs font-semibold text-ink-700">
                Số mã đề
                <select
                  value={variantCount}
                  onChange={(event) => setVariantCount(Number.parseInt(event.target.value, 10))}
                  className="rounded-lg border border-ink-100 bg-canvas-50 px-2.5 py-1.5 text-sm font-normal text-ink-900"
                >
                  {[1, 2, 4, 8].map((count) => <option key={count} value={count}>{count}</option>)}
                </select>
              </label>
              <button
                type="button"
                disabled={busy}
                onClick={() => void generate()}
                className="ml-auto rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
              >
                Sinh đề kiểm tra
              </button>
            </div>
          </Card>
        </>
      ) : null}

      {outputs.length > 0 ? (
        <Card className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold text-ink-900">Các lượt đã sinh</h2>
          {outputs.map((output) => (
            <div key={output.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-ink-100 px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-ink-900">
                  {GENERATION_MODES.find((item) => item.id === output.generation_mode)?.label ?? output.generation_mode}
                  {" · "}{output.variant_count} mã đề
                </p>
                <p className="text-xs text-ink-500">
                  {output.status === "ready"
                    ? `Tổng ${formatPoints(output.content?.totalPoints ?? 0)} điểm`
                      + ((output.content?.shortages?.length ?? 0) > 0
                        ? ` · ngân hàng thiếu câu ở ${output.content?.shortages?.length} ô`
                        : "")
                    : output.error_code
                      ? OUTPUT_ERROR[output.error_code] ?? output.error_code
                      : "Đang sinh…"}
                </p>
              </div>
              {output.status === "ready" ? (
                <button
                  type="button"
                  onClick={() => void download(output.id)}
                  className="rounded-lg border border-gold bg-gold-100 px-3 py-1.5 text-sm font-semibold text-gold-800"
                >
                  Tải cả bộ (.zip)
                </button>
              ) : (
                <span className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                  output.status === "failed"
                    ? "border-red-200 bg-red-50 text-red-700"
                    : "border-brand-200 bg-brand-50 text-brand-700"
                }`}>
                  {output.status === "failed" ? "Thất bại" : "Đang sinh"}
                </span>
              )}
            </div>
          ))}
        </Card>
      ) : null}
    </div>
  );
}

function blueprintErrorText(payload: { error?: string; issues?: string[] }): string {
  if (payload.error === "cannot_link_papers") return "Không gắn được đề tham khảo đã chọn.";
  if (payload.error === "cannot_build_blueprint") return "Chưa dựng được ma trận: hãy chọn ít nhất một chủ đề.";
  if (payload.error === "invalid_blueprint") return `Ma trận không hợp lệ: ${(payload.issues ?? []).slice(0, 2).join("; ")}`;
  if (payload.error === "invalid_draft") return `Thiếu thông tin: ${(payload.issues ?? []).slice(0, 2).join("; ")}`;
  return "Không lưu được ma trận. Thử lại.";
}

/** Điểm viết kiểu Việt Nam: 0,25 chứ không phải 0.25. */
function formatPoints(value: number): string {
  return (Math.round(value * 100) / 100).toString().replace(".", ",");
}
