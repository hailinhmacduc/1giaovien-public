import { NextResponse } from "next/server";
import { z } from "zod";
import { boundedJson, preschoolAccess } from "../../../../lib/preschool/api.js";
import { pexelsApiKey, storePexelsPhoto } from "../../../../lib/preschool/photos.js";

export async function POST(request: Request) {
  try {
    const access = await preschoolAccess();
    if (access.response) return access.response;
    const apiKey = pexelsApiKey();
    if (!apiKey) return NextResponse.json({ error: "photos_disabled" }, { status: 503 });
    const parsed = z.object({ photoId: z.number().int().positive().max(999_999_999_999) }).strict().safeParse(await boundedJson(request));
    if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
    const photo = await storePexelsPhoto(access.user.id, parsed.data.photoId, apiKey);
    if (!photo) return NextResponse.json({ error: "photo_unavailable" }, { status: 502 });
    return NextResponse.json({ photo });
  } catch (error) {
    const invalid = error instanceof SyntaxError || (error instanceof Error && ["too_large", "invalid_json"].includes(error.message));
    return NextResponse.json({ error: invalid ? "invalid_input" : "photo_save_failed" }, { status: invalid ? 400 : 500 });
  }
}
