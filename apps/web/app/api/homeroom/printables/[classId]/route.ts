import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { getPrintable, printableFileName, renderPrintableDoc, type PrintableSheet } from "../../../../../lib/homeroom/printables.js";
import type { Term } from "../../../../../lib/homeroom/school-year.js";

/** Tải bản Word (.doc) của một biểu mẫu sổ chủ nhiệm. */
export async function GET(request: Request, { params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const url = new URL(request.url);
  const rawSheet = url.searchParams.get("sheet");
  const sheet: PrintableSheet = rawSheet === "xep-loai" || rawSheet === "bien-ban" ? rawSheet : "danh-sach";
  const rawTerm = url.searchParams.get("term");
  const term: Term = rawTerm === "HK1" || rawTerm === "HK2" ? rawTerm : "CN";

  try {
    const printable = await getPrintable(supabase, classId, sheet, term, url.searchParams.get("meeting"));
    return new NextResponse(renderPrintableDoc(printable), {
      headers: {
        "content-type": "application/msword; charset=utf-8",
        "content-disposition": `attachment; filename="${printableFileName(printable)}"`,
      },
    });
  } catch (error) {
    console.error("GET printable failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
