import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { getFundView } from "../../../../../lib/homeroom/fund.js";
import { FundBoard } from "../../../../../components/homeroom/fund-board.js";
import { ScreenHeader } from "../../../../../components/homeroom/screen-header.js";

export const dynamic = "force-dynamic";

/** Thu quỹ lớp: bảng đối chiếu đã nộp / còn thiếu theo từng khoản thu. */
export default async function FundPage({ params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const supabase = await createServerSupabase();
  const view = await getFundView(supabase, classId);
  return (
    <div className="flex flex-col gap-4">
      <ScreenHeader spot="spot-fund" title="Thu quỹ lớp" description="Đối chiếu đã nộp / còn thiếu theo từng khoản thu" />
      <FundBoard classId={classId} initial={view} />
    </div>
  );
}
