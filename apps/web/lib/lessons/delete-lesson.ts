import type { SupabaseClient } from "@supabase/supabase-js";

export async function softDeleteLesson(
  sessionDb: SupabaseClient,
  serviceDb: SupabaseClient,
  lessonPlanId: string,
): Promise<{ status: "deleted" | "not_found" }> {
  const { data: lesson, error } = await sessionDb
    .from("lesson_plans")
    .select("id, organization_id")
    .eq("id", lessonPlanId)
    .maybeSingle();
  if (error) throw error;
  if (!lesson) return { status: "not_found" };
  const { data: updated, error: updateError } = await serviceDb
    .from("lesson_plans")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", lesson.id)
    .eq("organization_id", lesson.organization_id)
    .is("deleted_at", null)
    .select("id")
    .maybeSingle();
  if (updateError) throw updateError;
  return updated ? { status: "deleted" } : { status: "not_found" };
}
