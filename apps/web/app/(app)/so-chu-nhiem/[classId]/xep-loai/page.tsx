import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { getTermClassification } from "../../../../../lib/homeroom/classification.js";
import { currentTerm, type Term } from "../../../../../lib/homeroom/school-year.js";
import { ClassificationBoard } from "../../../../../components/homeroom/classification-board.js";
import { ScreenHeader } from "../../../../../components/homeroom/screen-header.js";

export const dynamic = "force-dynamic";

/** Xếp loại học tập / rèn luyện cuối kỳ theo Thông tư 22. */
export default async function ClassificationPage({
  params,
  searchParams,
}: {
  params: Promise<{ classId: string }>;
  searchParams: Promise<{ term?: string }>;
}) {
  const { classId } = await params;
  const { term: rawTerm } = await searchParams;
  // Mặc định là học kỳ đang diễn ra, không phải "Cả năm" — xem `currentTerm`.
  const term: Term = rawTerm === "HK1" || rawTerm === "HK2" || rawTerm === "CN" ? rawTerm : currentTerm();
  const supabase = await createServerSupabase();
  const view = await getTermClassification(supabase, classId, term);
  return (
    <div className="flex flex-col gap-4">
      <ScreenHeader spot="spot-ranking" title="Xếp loại cuối kỳ" description="Xếp loại học tập và rèn luyện theo Thông tư 22" />
      <ClassificationBoard classId={classId} initial={view} />
    </div>
  );
}
