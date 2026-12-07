"use client";

import React, { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronsRight, Sparkles } from "./ui/icons.js";
import { Card } from "./ui/card.js";
import type { EducationLevelCode } from "@soanday/db";

interface EducationLevelOption {
  code: EducationLevelCode;
  name_vi: string;
}

interface GradeOption {
  id: number;
  education_level_code: EducationLevelCode;
  name_vi: string;
}

interface SubjectOption {
  id: string;
  name_vi: string;
}

const DURATION_MINUTES_OPTIONS = [35, 40, 45, 50, 90, 120];

const SELECT_CLASS =
  "h-11 rounded-lg border border-canvas-300 bg-canvas-50 px-3 text-sm text-ink-900 outline-none transition focus:border-brand-500 focus-visible:ring-2 focus-visible:ring-brand-100";
const LABEL_CLASS = "flex flex-col gap-1.5 text-xs font-medium text-ink-500";

function RequiredMark() {
  return (
    <span aria-hidden="true" className="text-red-500">
      *
    </span>
  );
}

/**
 * "Tạo giáo án nhanh" — minimum fields to route into the create-lesson
 * wizard (Task 9) with values prefilled. Never generates directly here.
 *
 * "Tạo ngay" stays clickable even when fields are missing: a greyed-out button
 * reads as broken, so an incomplete form answers with a message naming the
 * missing fields instead. "Nâng cao" opens the same wizard with no minimum —
 * every prefill param is optional there.
 */
export function QuickCreateCard({
  educationLevels,
  grades,
  subjects,
}: {
  educationLevels: EducationLevelOption[];
  grades: GradeOption[];
  subjects: SubjectOption[];
}) {
  const router = useRouter();
  const [educationLevelCode, setEducationLevelCode] = useState("");
  const [gradeId, setGradeId] = useState("");
  const [subjectId, setSubjectId] = useState("");
  const [title, setTitle] = useState("");
  const [durationMinutes, setDurationMinutes] = useState(45);
  const [showMissing, setShowMissing] = useState(false);

  const subjectRef = useRef<HTMLSelectElement>(null);
  const gradeRef = useRef<HTMLSelectElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);

  const availableGrades = useMemo(
    () => (educationLevelCode ? grades.filter((grade) => grade.education_level_code === educationLevelCode) : grades),
    [grades, educationLevelCode],
  );

  const missingFields = [
    subjectId === "" ? "Môn học" : null,
    gradeId === "" ? "Lớp" : null,
    title.trim().length === 0 ? "Tên bài dạy" : null,
  ].filter((field): field is string => field !== null);
  const canCreate = missingFields.length === 0;

  /** Only non-empty values travel to the wizard: blanks would overwrite its own defaults. */
  function buildParams() {
    const params = new URLSearchParams();
    if (title.trim().length > 0) params.set("title", title.trim());
    if (gradeId !== "") params.set("gradeId", gradeId);
    if (subjectId !== "") params.set("subjectId", subjectId);
    if (educationLevelCode !== "") params.set("educationLevelCode", educationLevelCode);
    params.set("durationMinutes", String(durationMinutes));
    return params.toString();
  }

  function handleCreate() {
    if (!canCreate) {
      setShowMissing(true);
      const firstMissing =
        subjectId === "" ? subjectRef.current : gradeId === "" ? gradeRef.current : titleRef.current;
      firstMissing?.focus();
      return;
    }
    setShowMissing(false);
    router.push(`/lessons/new?${buildParams()}`);
  }

  function handleAdvanced() {
    router.push(`/lessons/new?${buildParams()}`);
  }

  return (
    <Card decor className="md:p-6">
      <h2 className="mb-4 flex items-center gap-2 font-display text-base font-bold text-ink-900">
        <Sparkles className="h-5 w-5 text-brand-500" aria-hidden="true" />
        Tạo giáo án nhanh
      </h2>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <label className={LABEL_CLASS}>
          Cấp học
          <select
            value={educationLevelCode}
            onChange={(event) => {
              setEducationLevelCode(event.target.value);
              setGradeId("");
            }}
            className={SELECT_CLASS}
          >
            <option value="">Chọn cấp học</option>
            {educationLevels.map((level) => (
              <option key={level.code} value={level.code}>
                {level.name_vi}
              </option>
            ))}
          </select>
        </label>

        <label className={LABEL_CLASS}>
          <span>
            Môn học <RequiredMark />
          </span>
          <select
            ref={subjectRef}
            value={subjectId}
            onChange={(event) => setSubjectId(event.target.value)}
            className={SELECT_CLASS}
          >
            <option value="">Chọn môn học</option>
            {subjects.map((subject) => (
              <option key={subject.id} value={subject.id}>
                {subject.name_vi}
              </option>
            ))}
          </select>
        </label>

        <label className={LABEL_CLASS}>
          <span>
            Lớp <RequiredMark />
          </span>
          <select
            ref={gradeRef}
            value={gradeId}
            onChange={(event) => setGradeId(event.target.value)}
            className={SELECT_CLASS}
          >
            <option value="">Chọn lớp</option>
            {availableGrades.map((grade) => (
              <option key={grade.id} value={grade.id}>
                {grade.name_vi}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[1fr_auto_auto] lg:items-end">
        <label className={LABEL_CLASS}>
          <span>
            Tên bài dạy <RequiredMark />
          </span>
          <input
            ref={titleRef}
            type="text"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="Nhập tên bài dạy hoặc chủ đề..."
            className="h-11 rounded-lg border border-canvas-300 bg-canvas-50 px-3 text-sm text-ink-900 placeholder:text-ink-500 outline-none transition focus:border-brand-500 focus-visible:ring-2 focus-visible:ring-brand-100"
          />
        </label>

        <label className={LABEL_CLASS}>
          Thời lượng
          <select
            value={durationMinutes}
            onChange={(event) => setDurationMinutes(Number(event.target.value))}
            className={`${SELECT_CLASS} lg:w-40`}
          >
            {DURATION_MINUTES_OPTIONS.map((minutes) => (
              <option key={minutes} value={minutes}>
                {minutes} phút
              </option>
            ))}
          </select>
        </label>

        <button
          type="button"
          onClick={handleCreate}
          className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-brand-500 px-5 text-sm font-semibold text-white transition hover:bg-brand-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
        >
          <Sparkles className="h-4 w-4" aria-hidden="true" />
          Tạo ngay
        </button>
      </div>

      {showMissing && !canCreate ? (
        <p role="alert" className="mt-3 text-sm text-red-600">
          Vui lòng bổ sung: {missingFields.join(", ")}.
        </p>
      ) : null}

      <button
        type="button"
        onClick={handleAdvanced}
        className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-brand-600 transition hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
      >
        <ChevronsRight className="h-4 w-4" aria-hidden="true" />
        Nâng cao
      </button>
    </Card>
  );
}
