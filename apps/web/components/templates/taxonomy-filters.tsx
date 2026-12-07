import React from "react";
import type { LessonTemplateEducationLevel } from "@soanday/domain";
import { ChevronDown, GraduationCap } from "../ui/icons.js";
import type { LessonTemplateTaxonomy } from "../../lib/lesson-templates/library-service.js";

const levelOrder: LessonTemplateEducationLevel[] = ["PRIMARY", "LOWER_SECONDARY", "UPPER_SECONDARY"];

export function TaxonomyFilters({ taxonomy, level, grade, subjectId, onLevelChange, onGradeChange, onSubjectChange }: {
  taxonomy: LessonTemplateTaxonomy;
  level?: LessonTemplateEducationLevel;
  grade?: number;
  subjectId?: string;
  onLevelChange: (value?: LessonTemplateEducationLevel) => void;
  onGradeChange: (value?: number) => void;
  onSubjectChange: (value?: string) => void;
}) {
  const grades = taxonomy.grades.filter((candidate) => !level || candidate.educationLevel === level);
  const allowedSubjects = new Set(taxonomy.gradeSubjects.filter((entry) => grade === undefined || entry.gradeId === grade).map((entry) => entry.subjectId));
  const subjects = taxonomy.subjects.filter((subject) => grade === undefined || allowedSubjects.has(subject.id));
  return (
    <div className="grid gap-3 sm:grid-cols-[minmax(260px,1.25fr)_minmax(150px,.75fr)_minmax(130px,.65fr)]">
      <div className="min-w-0">
        <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-ink-500">Cấp học</span>
        <div className="grid h-11 grid-cols-3 overflow-hidden rounded-lg border border-canvas-300 bg-canvas-50" role="group" aria-label="Cấp học">
          {levelOrder.map((candidate) => {
            const selected = level === candidate;
            return <button key={candidate} type="button" aria-pressed={selected} onClick={() => onLevelChange(selected ? undefined : candidate)} className={`border-r border-canvas-300 px-2 text-xs font-semibold transition last:border-r-0 ${selected ? "bg-brand-50 text-brand-700" : "text-ink-700 hover:bg-canvas-100"}`}>{taxonomy.levels.find((item) => item.code === candidate)?.nameVi ?? candidate}</button>;
          })}
        </div>
        <select aria-label="Cấp học" value={level ?? ""} onChange={(event) => onLevelChange(event.target.value ? event.target.value as LessonTemplateEducationLevel : undefined)} className="sr-only"><option value="">Tất cả cấp học</option>{levelOrder.map((candidate) => <option key={candidate} value={candidate}>{taxonomy.levels.find((item) => item.code === candidate)?.nameVi ?? candidate}</option>)}</select>
      </div>
      <FilterSelect label="Lớp" value={grade ? String(grade) : ""} onChange={(value) => onGradeChange(value ? Number(value) : undefined)}>
        <option value="">Tất cả lớp</option>
        {grades.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.nameVi}</option>)}
      </FilterSelect>
      <FilterSelect label="Môn học" value={subjectId ?? ""} onChange={(value) => onSubjectChange(value || undefined)}>
        <option value="">Tất cả môn học</option>
        {subjects.map((subject) => <option key={subject.id} value={subject.id}>{subject.nameVi}</option>)}
      </FilterSelect>
    </div>
  );
}

function FilterSelect({ label, value, onChange, children }: { label: string; value: string; onChange: (value: string) => void; children: React.ReactNode }) {
  return (
    <label className="relative block">
      <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-ink-500">{label}</span>
      {label === "Cấp học" ? <GraduationCap aria-hidden="true" className="pointer-events-none absolute bottom-3 left-3 h-4 w-4 text-ink-400" /> : null}
      <select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} className={`h-11 w-full appearance-none rounded-lg border border-canvas-300 bg-canvas-50 pr-9 text-sm font-medium text-ink-700 outline-none transition focus:border-brand-400 focus:ring-2 focus:ring-brand-100 ${label === "Cấp học" ? "pl-10" : "pl-3"}`}>
        {children}
      </select>
      <ChevronDown aria-hidden="true" className="pointer-events-none absolute bottom-3 right-3 h-4 w-4 text-ink-500" />
    </label>
  );
}
