import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { parseExamQuestionFilters } from "../../../../lib/exams/paper-input.js";

/**
 * Ngân hàng câu hỏi của giáo viên.
 *
 * Kèm theo danh sách là bảng ĐỘ PHỦ (chủ đề × mức độ × hình thức): đó là thứ
 * quyết định bước lập ma trận có bốc được câu hay không, nên giáo viên phải
 * thấy nó cùng lúc với danh sách chứ không phải ở một màn khác.
 */
export async function GET(request: Request) {
  const supabase = await createServerSupabase();
  let userId: string | null = null;
  try {
    const { data } = await supabase.auth.getUser();
    userId = data.user?.id ?? null;
  } catch {
    // getUser ném AuthSessionMissingError khi không có phiên — đó là 401.
    userId = null;
  }
  if (!userId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const filters = parseExamQuestionFilters(new URL(request.url).searchParams);

  let query = supabase
    .from("exam_questions")
    .select("id, exam_paper_id, topic, cognitive_level, format, points, body, source_page, review_status, created_at")
    .order("created_at", { ascending: true })
    .limit(300);
  if (filters.reviewStatus !== "all") query = query.eq("review_status", filters.reviewStatus);
  if (filters.topic) query = query.eq("topic", filters.topic);
  if (filters.cognitiveLevel) query = query.eq("cognitive_level", filters.cognitiveLevel);
  if (filters.examPaperId) query = query.eq("exam_paper_id", filters.examPaperId);

  // Độ phủ luôn tính trên TOÀN BỘ ngân hàng dùng được, không theo bộ lọc đang
  // xem: lọc "cần soát" mà bảng phủ cũng co theo thì con số vô nghĩa.
  const [{ data: items, error }, { data: coverageRows, error: coverageError }] = await Promise.all([
    query,
    supabase
      .from("exam_questions")
      .select("topic, cognitive_level, format")
      .neq("review_status", "rejected")
      .limit(2000),
  ]);

  if (error || coverageError) {
    console.error("GET /api/exams/questions failed", error ?? coverageError);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }

  const coverage = new Map<string, { topic: string; cognitiveLevel: string; format: string; count: number }>();
  for (const row of coverageRows ?? []) {
    const key = `${row.topic}|${row.cognitive_level}|${row.format}`;
    const existing = coverage.get(key);
    if (existing) existing.count += 1;
    else {
      coverage.set(key, {
        topic: row.topic as string,
        cognitiveLevel: row.cognitive_level as string,
        format: row.format as string,
        count: 1,
      });
    }
  }

  return NextResponse.json({
    items: items ?? [],
    coverage: [...coverage.values()].sort((left, right) => left.topic.localeCompare(right.topic, "vi")),
    totals: {
      usable: coverageRows?.length ?? 0,
      needsReview: (items ?? []).filter((item) => item.review_status === "needs_review").length,
    },
  });
}
