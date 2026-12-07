import { ExamWorkspace } from "../../../../components/toolkit/exams/exam-workspace.js";
import { createServerSupabase } from "../../../../lib/supabase/server.js";

/**
 * Màn "Đề kiểm tra". Tab đầu từng là bộ sinh đề cũ (`deriveQuiz`) — không gọi AI,
 * chỉ viết lại mục tiêu bài thành câu hỏi, và đề ra xong không đi đâu tiếp. Giờ
 * mọi đường tạo đề đều đi qua ngân hàng câu hỏi và ma trận trong `ExamWorkspace`.
 */
export default async function QuizzesToolkitPage() {
  // Danh mục lớp/môn là bảng tra cứu không có RLS; đọc ở server để các tab có ngay.
  const supabase = await createServerSupabase();
  const [{ data: grades }, { data: subjects }] = await Promise.all([
    supabase.from("grades").select("id, name_vi").order("id"),
    supabase.from("subjects").select("id, name_vi").order("name_vi"),
  ]);
  return <ExamWorkspace grades={grades ?? []} subjects={subjects ?? []} />;
}
