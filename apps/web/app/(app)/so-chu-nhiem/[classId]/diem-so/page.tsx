import { filterSubjectsByLevel, normalizeEducationLevel } from "@soanday/domain";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { getGradebook, findDefaultGradebookKey } from "../../../../../lib/homeroom/gradebook.js";
import { GradebookGrid } from "../../../../../components/homeroom/grades-grid.js";
import { ScreenHeader } from "../../../../../components/homeroom/screen-header.js";

export const dynamic = "force-dynamic";

/** Bảng điểm/Đánh giá: renderer is resolved from the class level + subject policy. */
export default async function GradesPage({
  params,
  searchParams,
}: {
  params: Promise<{ classId: string }>;
  searchParams: Promise<{ subject?: string; term?: string }>;
}) {
  const { classId } = await params;
  const sp = await searchParams;
  const supabase = await createServerSupabase();

  // With no explicit filter, default to an existing gradebook (real data)
  // instead of an empty (chung, Cả năm) book, so the screen isn't blank.
  let term = sp.term ?? "CN";
  let subjectId = sp.subject ?? null;
  if (!sp.term && !sp.subject) {
    const fallback = await findDefaultGradebookKey(supabase, classId);
    if (fallback) {
      term = fallback.term;
      subjectId = fallback.subjectId;
    }
  }

  const [{ data: cls }, { data: subjects }] = await Promise.all([
    supabase.from("homeroom_classes").select("education_level").eq("id", classId).maybeSingle(),
    supabase.from("subjects").select("id, name_vi").order("name_vi"),
  ]);

  // Only offer subjects the class's education level actually assesses, per the
  // 2018 curriculum (TT32/2018): e.g. a primary class never lists Vật lí/Hóa/Sinh,
  // and THCS lists integrated Khoa học tự nhiên instead of the three separately.
  const levelSubjects = filterSubjectsByLevel(
    (subjects ?? []) as Array<{ id: string; name_vi: string }>,
    normalizeEducationLevel(cls?.education_level),
  );

  // Môn lạc cấp (link cũ, dấu trang cũ) thì quay về mặc định thay vì để
  // getGradebook ném lỗi ra màn hình trắng: API chặn để dữ liệu sai không vào
  // được DB, còn ở đây người dùng chỉ cần thấy một bảng điểm dùng được.
  const allowedSubject = (id: string | null) => !id || levelSubjects.some((row) => row.id === id);
  if (!allowedSubject(subjectId)) {
    const fallback = await findDefaultGradebookKey(supabase, classId);
    term = fallback?.term ?? term;
    subjectId = fallback && allowedSubject(fallback.subjectId) ? fallback.subjectId : null;
  }

  const gradebook = await getGradebook(supabase, classId, subjectId, term);

  return (
    <div className="flex flex-col gap-4">
      <ScreenHeader spot="spot-grades" title="Sổ điểm" description="Nhập điểm theo môn và theo kỳ; trung bình tính tự động" />
      <GradebookGrid
        classId={classId}
        term={term}
        subjectId={subjectId}
        subjects={levelSubjects}
        initial={gradebook}
      />
    </div>
  );
}
