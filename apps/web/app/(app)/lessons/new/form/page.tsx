import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { SampleFormLessonCreator } from "../../../../../components/lessons/sample-form-lesson-creator.js";

/**
 * "Tạo giáo án theo form mẫu": pick or upload a sample giáo án, confirm the
 * lesson info, then write it in the custom-form editor (AI only assists there).
 */
export default async function NewLessonFromFormPage() {
  const supabase = await createServerSupabase();
  const [{ data: educationLevels }, { data: grades }, { data: subjects }, preferenceResult] = await Promise.all([
    supabase.from("education_levels").select("code, name_vi"),
    supabase.from("grades").select("id, education_level_code, name_vi").order("id"),
    supabase.from("subjects").select("id, name_vi").order("name_vi"),
    // A failed read only costs the prefill.
    supabase.from("teacher_preferences").select("default_grade_id, default_subject_id, default_duration_minutes").maybeSingle(),
  ]);
  const preferences = preferenceResult.data as {
    default_grade_id: number | null;
    default_subject_id: string | null;
    default_duration_minutes: number | null;
  } | null;

  return (
    <SampleFormLessonCreator
      educationLevels={educationLevels ?? []}
      grades={grades ?? []}
      subjects={subjects ?? []}
      defaults={{
        gradeId: preferences?.default_grade_id ?? null,
        subjectId: preferences?.default_subject_id ?? null,
        durationMinutes: preferences?.default_duration_minutes ?? null,
      }}
    />
  );
}
