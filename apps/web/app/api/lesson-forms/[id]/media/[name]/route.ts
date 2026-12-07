import { NextResponse } from "next/server";
import { z } from "zod";
import { createServerSupabase } from "../../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../../lib/supabase/service.js";
import { FormMediaError, getFormImage } from "../../../../../../lib/lesson-forms/form-media.js";

export const runtime = "nodejs";

const idSchema = z.string().uuid();

/** Một ảnh trong file giáo án mẫu của chính giáo viên. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string; name: string }> }) {
  const { id, name } = await params;
  if (!idSchema.safeParse(id).success) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const image = await getFormImage({ db: supabase, service: createServiceSupabase(), userId: user.id, formId: id, name: decodeURIComponent(name) });
    return new Response(Buffer.from(image.data), {
      headers: {
        "Content-Type": image.contentType,
        // File gốc không bao giờ đổi sau khi tải lên, nên ảnh cũng không đổi.
        "Cache-Control": "private, max-age=86400, immutable",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (error instanceof FormMediaError) return NextResponse.json({ error: error.code }, { status: error.status });
    console.error("GET /api/lesson-forms/[id]/media/[name] failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
