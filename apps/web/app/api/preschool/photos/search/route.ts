import { NextResponse } from "next/server";
import { z } from "zod";
import { searchPexelsPhotos } from "@soanday/domain";
import { preschoolAccess } from "../../../../../lib/preschool/api.js";
import { consumePhotoSearch, pexelsApiKey } from "../../../../../lib/preschool/photos.js";

export async function GET(request: Request) {
  try {
    const access = await preschoolAccess();
    if (access.response) return access.response;
    const apiKey = pexelsApiKey();
    if (!apiKey) return NextResponse.json({ error: "photos_disabled" }, { status: 503 });
    const query = z.string().trim().min(1).max(80).safeParse(new URL(request.url).searchParams.get("q") ?? "");
    if (!query.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
    const remaining = await consumePhotoSearch(access.user.id);
    if (remaining === null) return NextResponse.json({ error: "daily_limit_reached" }, { status: 429 });
    const photos = await searchPexelsPhotos(query.data, apiKey, { perPage: 18 });
    return NextResponse.json({
      photos: photos.map(({ id, alt, photographer, thumbUrl }) => ({ id, alt, photographer, thumbUrl })),
      remaining,
    });
  } catch {
    return NextResponse.json({ error: "photo_search_failed" }, { status: 500 });
  }
}
