import { GenerationProgress, type GenerationMeta } from "../../../../../components/generation-progress.js";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";

function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** Supabase returns a nested single-row relation as either an object or a one-element array. */
function nameOf(relation: unknown): string | undefined {
  const row = Array.isArray(relation) ? relation[0] : relation;
  const value = (row as { name_vi?: unknown } | null | undefined)?.name_vi;
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/**
 * Best-effort lesson metadata for the progress header's summary card. Purely
 * decorative context — a failed lookup simply hides the card rather than
 * blocking the page, so the query is deliberately forgiving.
 */
async function loadMeta(lessonId: string): Promise<GenerationMeta | undefined> {
  try {
    const supabase = await createServerSupabase();
    const { data } = await supabase
      .from("lesson_plans")
      .select("duration_minutes, subjects(name_vi), grades(name_vi)")
      .eq("id", lessonId)
      .maybeSingle();
    if (!data) return undefined;
    const row = data as { duration_minutes?: number | null; subjects?: unknown; grades?: unknown };
    const meta: GenerationMeta = {
      subject: nameOf(row.subjects),
      grade: nameOf(row.grades),
      durationMinutes: typeof row.duration_minutes === "number" ? row.duration_minutes : undefined,
    };
    return meta.subject || meta.grade || meta.durationMinutes ? meta : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Reload-safe generation progress screen. Does not start generation itself
 * beyond passing `?job=` through — `GenerationProgress` (client) owns
 * POSTing `/generate` when no job id is present and polling `/api/jobs/[id]`
 * until the run completes or fails.
 */
export default async function GeneratingPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  const initialJobId = firstParam(sp.job);
  const meta = await loadMeta(id);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold text-ink-900">Đang soạn giáo án</h1>
        <p className="mt-1 text-sm text-ink-500">
          1giaovien đang xử lý yêu cầu của bạn. Vui lòng giữ màn hình này mở để theo dõi tiến trình và tự chuyển sang
          trình soạn khi hoàn tất. Nếu cần làm việc khác, hãy mở ở tab mới.
        </p>
      </div>

      <GenerationProgress lessonId={id} initialJobId={initialJobId} meta={meta} />
    </div>
  );
}
