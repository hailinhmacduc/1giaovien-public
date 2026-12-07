import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { getPrintable, type PrintableSheet } from "../../../../../lib/homeroom/printables.js";
import { currentTerm, type Term } from "../../../../../lib/homeroom/school-year.js";
import { PrintableSheetView } from "../../../../../components/homeroom/printable-sheet.js";

export const dynamic = "force-dynamic";

/** Bản in A4 các biểu mẫu sổ chủ nhiệm (in trực tiếp hoặc lưu PDF từ trình duyệt). */
export default async function PrintPage({
  params,
  searchParams,
}: {
  params: Promise<{ classId: string }>;
  searchParams: Promise<{ sheet?: string; term?: string; meeting?: string }>;
}) {
  const { classId } = await params;
  const sp = await searchParams;
  const sheet: PrintableSheet = sp.sheet === "xep-loai" || sp.sheet === "bien-ban" ? sp.sheet : "danh-sach";
  // Bản in cũng mặc định học kỳ đang diễn ra, để "In xếp loại" ra được tờ
  // có số liệu thay vì một tờ trống.
  const term: Term = sp.term === "HK1" || sp.term === "HK2" || sp.term === "CN" ? sp.term : currentTerm();
  const supabase = await createServerSupabase();
  const printable = await getPrintable(supabase, classId, sheet, term, sp.meeting ?? null);
  return <PrintableSheetView classId={classId} printable={printable} sheet={sheet} term={term} meetingId={sp.meeting ?? null} />;
}
