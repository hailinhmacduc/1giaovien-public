import { NextResponse } from "next/server";
import { validateStudentRows, type RawStudentRow } from "@soanday/domain";
import { createServerSupabase } from "../../../../../../lib/supabase/server.js";
import { importStudentsToClass } from "../../../../../../lib/homeroom/students.js";

/**
 * Bulk-imports students into a class. The shared domain validator runs first;
 * if any row is invalid the whole import is rejected (no partial silent insert,
 * docs/09). Valid rows are committed by the transactional RPC.
 */
export async function POST(request: Request, { params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: { rows?: RawStudentRow[] } = {};
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  const rows = body.rows ?? [];
  if (rows.length === 0) return NextResponse.json({ error: "no_rows" }, { status: 400 });

  const validation = validateStudentRows(rows);
  if (validation.invalidCount > 0) {
    return NextResponse.json(
      { error: "invalid_rows", issues: validation.rows.filter((r) => !r.valid).map((r) => ({ row: r.rowNumber, errors: r.errors })) },
      { status: 400 },
    );
  }

  try {
    const imported = await importStudentsToClass(
      supabase,
      classId,
      validation.rows.map((r) => ({
        full_name: r.fullName,
        student_code: r.studentCode ?? undefined,
        gender: r.gender ?? undefined,
        date_of_birth: r.dateOfBirth ?? undefined,
        email: r.email ?? undefined,
        phone: r.phone ?? undefined,
        group: r.group ?? undefined,
        guardian_name: r.guardianName ?? undefined,
        guardian_phone: r.guardianPhone ?? undefined,
      })),
    );
    return NextResponse.json({ imported }, { status: 201 });
  } catch (error) {
    console.error("POST student import failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
