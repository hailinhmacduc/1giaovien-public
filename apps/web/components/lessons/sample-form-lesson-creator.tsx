"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { normalizeEducationLevel } from "@soanday/domain/src/homeroom/gradebook-policy.js";
import { filterSubjectsByLevel } from "@soanday/domain/src/homeroom/subject-catalog.js";
import { ArrowLeft, PencilLine, ShieldCheck, Sparkles, Upload } from "../ui/icons.js";
import { Modal } from "../ui/modal.js";
import { Button } from "../ui/button.js";
import { SampleFormPicker, type SampleFormSelection } from "../wizard/sample-form-picker.js";
import { CARD_CLASS, CARD_TITLE_CLASS, FIELD_CLASS, ICON_BADGE_CLASS, LABEL_CLASS } from "../wizard/field-styles.js";
import type { EducationLevelOption, GradeOption, SubjectOption } from "../wizard/types.js";
import { matchDetectedSubject } from "../../lib/lesson-forms/form-tree.js";
import { queryKeys } from "../../lib/client-data/query-keys.js";

export { matchDetectedSubject };

interface NeedsInfo {
  form: SampleFormSelection;
  content: "keep" | "blank";
  missing: string[];
  title: string;
  gradeId: number | null;
  detectedSubject: string | null;
  durationMinutes: number;
}

/**
 * "Tạo giáo án theo form mẫu": upload (or pick) a sample and go straight to
 * editing it — tên bài, lớp, môn and số tiết are read from the sample. Only
 * when the sample does not state lớp/môn does a small dialog ask for them.
 */
export function SampleFormLessonCreator({
  educationLevels,
  grades,
  subjects,
}: {
  educationLevels: EducationLevelOption[];
  grades: GradeOption[];
  subjects: SubjectOption[];
  defaults?: { gradeId: number | null; subjectId: string | null; durationMinutes: number | null };
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needsInfo, setNeedsInfo] = useState<NeedsInfo | null>(null);
  // "Dùng giáo án này làm khung mẫu" tạo giáo án MỚI: hỏi tên bài mới trước đã.
  const [templateFor, setTemplateFor] = useState<SampleFormSelection | null>(null);

  async function createLesson(form: SampleFormSelection, extra: Record<string, unknown> = {}) {
    if (busyId) return;
    setBusyId(form.id);
    setError(null);
    try {
      const response = await fetch(`/api/lesson-forms/${form.id}/lesson`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(extra),
      });
      const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      if (response.status === 422 && body.error === "needs_info") {
        setNeedsInfo({
          form,
          content: extra.content === "keep" ? "keep" : "blank",
          missing: Array.isArray(body.missing) ? body.missing.map(String) : ["grade", "subject"],
          title: typeof body.title === "string" ? body.title : form.name,
          gradeId: typeof body.gradeId === "number" ? body.gradeId : null,
          detectedSubject: typeof body.detectedSubject === "string" ? body.detectedSubject : null,
          durationMinutes: typeof body.durationMinutes === "number" ? body.durationMinutes : 45,
        });
        setBusyId(null);
        return;
      }
      if (!response.ok || typeof body.id !== "string") {
        setError(body.error === "subscription_required"
          ? "Tính năng cần tài khoản đang còn hạn sử dụng."
          : body.error === "not_ready"
            ? "Form này chưa sẵn sàng hoặc đã bị xoá. Hãy tải lại giáo án mẫu."
            : "Không tạo được giáo án. Vui lòng thử lại.");
        setBusyId(null);
        return;
      }
      await queryClient.invalidateQueries({ queryKey: queryKeys.lessons, refetchType: "active" });
      router.push(`/lessons/${body.id}`);
    } catch {
      setError("Không tạo được giáo án. Vui lòng thử lại.");
      setBusyId(null);
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5">
      <div>
        <Link href="/lessons/new" className="inline-flex items-center gap-1 text-sm text-ink-500 hover:text-ink-800">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Chọn cách soạn khác
        </Link>
        <h1 className="mt-2 text-2xl font-bold text-ink-900 md:text-3xl">Tạo giáo án theo form mẫu</h1>
        <p className="mt-1 text-sm text-ink-500">Tải giáo án mẫu lên là vào soạn ngay: sửa trực tiếp trên nội dung của mẫu, AI đề xuất cho từng phần.</p>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
        <section className={CARD_CLASS}>
          <h2 className={CARD_TITLE_CLASS}>
            <span className={ICON_BADGE_CLASS}>
              <Upload className="h-5 w-5" aria-hidden="true" />
            </span>
            Giáo án mẫu của bạn
          </h2>
          <div className="mt-4 flex flex-col gap-3">
            {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
            <SampleFormPicker
              selectedId={busyId}
              busyId={busyId}
              onEdit={(form) => void createLesson(form, { content: "keep" })}
              onSelect={(form) => { if (form) setTemplateFor(form); }}
            />
          </div>
        </section>

        <aside className={`${CARD_CLASS} lg:self-start`}>
          <h2 className={CARD_TITLE_CLASS}>
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-violet-50 text-violet-600">
              <Sparkles className="h-5 w-5" aria-hidden="true" />
            </span>
            Cách hoạt động
          </h2>
          <ol className="mt-3 flex flex-col gap-2.5 text-sm text-ink-700">
            <li className="flex gap-2"><Upload className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" aria-hidden="true" />Tải giáo án mẫu: hệ thống bóc tách các mục, bảng, hoạt động và tự nhận tên bài, lớp, môn.</li>
            <li className="flex gap-2"><PencilLine className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" aria-hidden="true" />Sửa trực tiếp nội dung trong từng phần cho bài của bạn; tự lưu liên tục.</li>
            <li className="flex gap-2"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" aria-hidden="true" />Bấm “AI gợi ý” ở từng phần để nhận đề xuất, “AI kiểm tra” để rà soát trước khi xuất Word.</li>
          </ol>
        </aside>
      </div>

      {templateFor ? (
        <LessonInfoDialog
          mode="template"
          info={{ form: templateFor, content: "blank", missing: [], title: "", gradeId: null, detectedSubject: null, durationMinutes: 45 }}
          educationLevels={educationLevels}
          grades={grades}
          subjects={subjects}
          onCancel={() => setTemplateFor(null)}
          onSubmit={(values) => {
            const form = templateFor;
            setTemplateFor(null);
            void createLesson(form, {
              content: "blank",
              title: values.title,
              ...(values.gradeId ? { gradeId: values.gradeId } : {}),
              ...(values.subjectId ? { subjectId: values.subjectId } : {}),
            });
          }}
        />
      ) : null}

      {needsInfo ? (
        <LessonInfoDialog
          mode="missing"
          info={needsInfo}
          educationLevels={educationLevels}
          grades={grades}
          subjects={subjects}
          onCancel={() => setNeedsInfo(null)}
          onSubmit={(values) => {
            if (!values.gradeId || !values.subjectId) return;
            const { form, content } = needsInfo;
            setNeedsInfo(null);
            // Giữ đúng lựa chọn lúc đầu: đang "Sửa giáo án" thì không được thành "khung mẫu".
            void createLesson(form, { ...values, content });
          }}
        />
      ) : null}
    </div>
  );
}

/**
 * Hộp thoại thông tin bài dạy, hai tình huống:
 * - `missing`: file mẫu không ghi lớp/môn — bắt buộc chọn.
 * - `template`: dùng giáo án mẫu làm khung cho bài MỚI — bắt buộc đặt tên bài
 *   mới; lớp/môn để trống thì lấy theo file mẫu.
 */
function LessonInfoDialog({
  mode,
  info,
  educationLevels,
  grades,
  subjects,
  onCancel,
  onSubmit,
}: {
  mode: "missing" | "template";
  info: NeedsInfo;
  educationLevels: EducationLevelOption[];
  grades: GradeOption[];
  subjects: SubjectOption[];
  onCancel: () => void;
  onSubmit: (values: { gradeId: number | null; subjectId: string | null; title: string }) => void;
}) {
  const knownGrade = grades.find((grade) => grade.id === info.gradeId);
  const [level, setLevel] = useState(knownGrade?.education_level_code ?? "");
  const [gradeId, setGradeId] = useState(knownGrade ? String(knownGrade.id) : "");
  const levelSubjects = useMemo(
    () => (level ? filterSubjectsByLevel(subjects, normalizeEducationLevel(level)) : []),
    [subjects, level],
  );
  const [subjectId, setSubjectId] = useState(() => matchDetectedSubject(levelSubjects, info.detectedSubject)?.id ?? "");
  const [title, setTitle] = useState(info.title);
  const template = mode === "template";
  // Chọn lớp mà chưa chọn môn (hoặc ngược lại) thì chưa đủ để đổi so với mẫu.
  const pairComplete = (gradeId === "") === (subjectId === "");
  const ready = title.trim() !== "" && (template ? pairComplete : gradeId !== "" && subjectId !== "");

  return (
    <Modal
      title={template ? `Tạo giáo án mới từ “${info.form.name}”` : "Giáo án mẫu chưa ghi lớp hoặc môn"}
      description={template
        ? "Giáo án mới dùng khung (mục, bảng, hoạt động) của mẫu, phần nội dung để trống cho bạn soạn. Đặt tên bài dạy mới; lớp và môn để trống thì lấy theo mẫu."
        : "Chọn giúp hệ thống lớp và môn của bài này, các thông tin khác đã lấy từ file mẫu."}
      onClose={onCancel}
      onSubmit={() => {
        if (ready) onSubmit({ gradeId: gradeId ? Number(gradeId) : null, subjectId: subjectId || null, title: title.trim() });
      }}
      footer={(
        <>
          <Button variant="secondary" onClick={onCancel}>Huỷ</Button>
          <Button type="submit" disabled={!ready}>{template ? "Tạo giáo án mới" : "Vào soạn"}</Button>
        </>
      )}
    >
      <div className="flex flex-col gap-3">
        <label className={LABEL_CLASS}>
          Tên bài dạy{template ? " mới" : ""}
          <input
            value={title}
            maxLength={300}
            placeholder={template ? "VD: Bài 22: Đại lượng tỉ lệ thuận" : undefined}
            onChange={(event) => setTitle(event.target.value)}
            className={FIELD_CLASS}
          />
        </label>
        <label className={LABEL_CLASS}>
          Cấp học
          <select value={level} onChange={(event) => { setLevel(event.target.value); setGradeId(""); setSubjectId(""); }} className={FIELD_CLASS}>
            <option value="">{template ? "Giống giáo án mẫu" : "Chọn cấp học"}</option>
            {educationLevels.map((entry) => <option key={entry.code} value={entry.code}>{entry.name_vi}</option>)}
          </select>
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className={LABEL_CLASS}>
            Lớp
            <select value={gradeId} disabled={!level} onChange={(event) => setGradeId(event.target.value)} className={`${FIELD_CLASS} disabled:opacity-60`}>
              <option value="">{template ? "Giống mẫu" : "Chọn lớp"}</option>
              {grades.filter((grade) => grade.education_level_code === level).map((grade) => <option key={grade.id} value={grade.id}>{grade.name_vi}</option>)}
            </select>
          </label>
          <label className={LABEL_CLASS}>
            Môn học
            <select value={subjectId} disabled={!level} onChange={(event) => setSubjectId(event.target.value)} className={`${FIELD_CLASS} disabled:opacity-60`}>
              <option value="">{template ? "Giống mẫu" : "Chọn môn"}</option>
              {levelSubjects.map((subject) => <option key={subject.id} value={subject.id}>{subject.name_vi}</option>)}
            </select>
          </label>
        </div>
        {template && !pairComplete ? <p className="text-xs text-amber-700">Chọn cả lớp và môn, hoặc để trống cả hai để giữ theo mẫu.</p> : null}
      </div>
    </Modal>
  );
}
