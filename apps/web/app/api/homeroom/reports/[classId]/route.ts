import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { createReportSnapshot, getReportSnapshot, listReportSnapshots, type ReportPeriodType } from "../../../../../lib/homeroom/reports.js";

const VALID: ReportPeriodType[] = ["week", "month", "term", "year"];

export async function GET(_request: Request, { params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    // `?id=` mở lại đúng ảnh chụp đã lưu thay vì dựng một cái mới trên số liệu
    // hôm nay — báo cáo tháng trước phải giữ nguyên số của tháng trước.
    const snapshotId = new URL(_request.url).searchParams.get("id");
    if (snapshotId) {
      const snapshot = await getReportSnapshot(supabase, classId, snapshotId);
      if (!snapshot) return NextResponse.json({ error: "not_found" }, { status: 404 });
      return NextResponse.json(snapshot);
    }
    const items = await listReportSnapshots(supabase, classId);
    return NextResponse.json({ items });
  } catch (error) {
    console.error("GET /api/homeroom/reports failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: { type?: string; periodStart?: string; periodEnd?: string; teacherComment?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  if (!VALID.includes(body.type as ReportPeriodType) || !body.periodStart || !body.periodEnd) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }

  try {
    const result = await createReportSnapshot(
      supabase,
      user.id,
      classId,
      body.periodStart,
      body.periodEnd,
      body.type as ReportPeriodType,
      body.teacherComment,
    );
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    console.error("POST /api/homeroom/reports failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
