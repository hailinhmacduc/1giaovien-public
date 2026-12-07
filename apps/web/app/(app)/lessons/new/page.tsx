import Link from "next/link";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { ArrowRight, CheckCircle2, FileText, PencilLine, ShieldCheck, Sparkles, Upload } from "../../../../components/ui/icons.js";
import { LessonWizard } from "../../../../components/wizard/lesson-wizard.js";
import { resolveWizardInitial, type WizardPreferences, type WizardTemplateRow } from "../../../../lib/lessons/wizard-initial.js";

function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * Create-lesson wizard entry point. Step 1 is prefilled from the chosen
 * template, else the dashboard quick-create query params, else the teacher's
 * own "Mặc định soạn bài" / "Cấp dạy học" settings. None are required, and all
 * are re-validated client- and server-side before anything is persisted.
 */
export default async function NewLessonPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  // Plain "Tạo giáo án mới" opens the choice between the two ways to author.
  // Deep links that already carry wizard input (dashboard quick-create,
  // "Dùng mẫu") keep landing straight in the AI wizard.
  const wizardKeys = ["mode", "templateId", "title", "gradeId", "subjectId", "educationLevelCode", "durationMinutes"];
  if (!wizardKeys.some((key) => firstParam(params[key]))) return <NewLessonChooser />;

  const supabase = await createServerSupabase();

  const templateId = firstParam(params.templateId);
  const [{ data: educationLevels }, { data: grades }, { data: subjects }, templateResult, preferenceResult, profileResult] = await Promise.all([
    supabase.from("education_levels").select("code, name_vi"),
    supabase.from("grades").select("id, education_level_code, name_vi").order("id"),
    supabase.from("subjects").select("id, name_vi").order("name_vi"),
    templateId
      ? supabase.from("lesson_templates").select("id, name, grade_id, subject_id, duration_minutes, input_config").eq("id", templateId).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    // The teacher's own rows, through RLS. A failed read only costs a prefill,
    // so it must never keep the wizard from opening.
    supabase.from("teacher_preferences").select("default_grade_id, default_subject_id, default_duration_minutes").maybeSingle(),
    supabase.from("teacher_profiles").select("levels").maybeSingle(),
  ]);

  const preferences = preferenceResult.data as {
    default_grade_id: number | null;
    default_subject_id: string | null;
    default_duration_minutes: number | null;
  } | null;
  const savedDefaults: WizardPreferences | null = preferences
    ? {
      defaultGradeId: preferences.default_grade_id,
      defaultSubjectId: preferences.default_subject_id,
      defaultDurationMinutes: preferences.default_duration_minutes,
    }
    : null;

  return (
    <LessonWizard
      educationLevels={educationLevels ?? []}
      grades={grades ?? []}
      subjects={subjects ?? []}
      initial={resolveWizardInitial({
        template: (templateResult.data as WizardTemplateRow | null) ?? null,
        params: {
          title: firstParam(params.title),
          gradeId: firstParam(params.gradeId),
          subjectId: firstParam(params.subjectId),
          educationLevelCode: firstParam(params.educationLevelCode),
          durationMinutes: firstParam(params.durationMinutes),
        },
        preferences: savedDefaults,
        levels: (profileResult.data as { levels: string[] | null } | null)?.levels ?? [],
      })}
    />
  );
}

function NewLessonChooser() {
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold text-ink-900 md:text-3xl">Tạo giáo án mới</h1>
        <p className="mt-1 text-sm text-ink-500">Chọn cách bạn muốn soạn giáo án.</p>
      </div>
      <div className="grid grid-cols-1 gap-5 md:grid-cols-[1.15fr_1fr]">
        <Link
          href="/lessons/new?mode=ai"
          className="group relative flex flex-col gap-4 overflow-hidden rounded-2xl bg-gradient-to-br from-brand-500 to-brand-700 p-6 text-white shadow-lg ring-1 ring-brand-600 transition hover:-translate-y-0.5 hover:shadow-xl focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-200 md:p-8"
        >
          <span className="absolute right-4 top-4 rounded-full bg-white/20 px-2.5 py-1 text-xs font-semibold">Khuyên dùng</span>
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/20">
            <Sparkles className="h-6 w-6" aria-hidden="true" />
          </span>
          <span>
            <span className="block text-xl font-bold md:text-2xl">Soạn giáo án bằng AI</span>
            <span className="mt-2 block text-sm leading-6 text-white/90">
              AI soạn giáo án bám sát bài trong SGK hoặc theo mô tả của bạn, rồi bạn chỉnh sửa và xuất Word.
            </span>
          </span>
          <ul className="flex flex-col gap-1.5 text-sm text-white/90">
            {["Bám sát SGK hoặc tự soạn theo mô tả", "Có mục tiêu, thiết bị, tiến trình 4 hoạt động", "Tạo slide, phiếu học tập từ giáo án"].map((item) => (
              <li key={item} className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                {item}
              </li>
            ))}
          </ul>
          <span className="mt-auto inline-flex items-center gap-2 self-start rounded-xl bg-white px-4 py-2.5 text-sm font-semibold text-brand-700 transition group-hover:gap-3">
            Bắt đầu soạn bằng AI
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </span>
        </Link>

        <Link
          href="/lessons/new/form"
          className="group flex flex-col gap-4 rounded-2xl border border-canvas-300 bg-canvas-50 p-6 shadow-sm transition hover:-translate-y-0.5 hover:border-brand-300 hover:shadow-md focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-100 md:p-8"
        >
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-50 text-brand-600">
            <FileText className="h-6 w-6" aria-hidden="true" />
          </span>
          <span>
            <span className="block text-xl font-bold text-ink-900">Tạo giáo án theo form mẫu</span>
            <span className="mt-2 block text-sm leading-6 text-ink-700">
              Tải lên giáo án mẫu của trường/tổ, hệ thống bóc tách đúng các mục và nội dung để bạn sửa trực tiếp. AI đề xuất nội dung cho từng phần và kiểm tra giáo án.
            </span>
          </span>
          <ul className="flex flex-col gap-1.5 text-sm text-ink-700">
            {[
              { icon: Upload, text: "Tải Word/PDF mẫu là vào soạn ngay" },
              { icon: PencilLine, text: "Sửa trực tiếp trên nội dung, bảng của mẫu" },
              { icon: ShieldCheck, text: "AI đề xuất từng phần và kiểm tra giáo án" },
            ].map((item) => (
              <li key={item.text} className="flex items-center gap-2">
                <item.icon className="h-4 w-4 shrink-0 text-brand-600" aria-hidden="true" />
                {item.text}
              </li>
            ))}
          </ul>
          <span className="mt-auto inline-flex items-center gap-2 self-start rounded-xl border border-brand-200 bg-brand-50 px-4 py-2.5 text-sm font-semibold text-brand-700 transition group-hover:gap-3">
            Tạo theo form mẫu
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </span>
        </Link>
      </div>
    </div>
  );
}
