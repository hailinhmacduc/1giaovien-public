import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../lib/supabase/service.js";
import { removeTeacherAvatar, replaceTeacherAvatar, validateAvatarImage } from "../../../../lib/settings/avatar.js";

// The image limit plus room for the multipart envelope around it.
const MAX_MULTIPART_BYTES = 5 * 1024 * 1024 + 64 * 1024;

class MultipartTooLargeError extends Error {}

/**
 * Reads the multipart body under a hard ceiling so an oversized upload is cut
 * off mid-stream instead of being buffered whole and rejected afterwards.
 */
async function boundedFormData(request: Request): Promise<FormData> {
  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isSafeInteger(declaredLength) && declaredLength > MAX_MULTIPART_BYTES) throw new MultipartTooLargeError();
  if (!request.body) throw new Error("invalid_image");

  let bytesRead = 0;
  const boundedBody = request.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      bytesRead += chunk.byteLength;
      if (bytesRead > MAX_MULTIPART_BYTES) {
        controller.error(new MultipartTooLargeError());
        return;
      }
      controller.enqueue(chunk);
    },
  }));
  const boundedRequest = new Request(request.url, {
    method: request.method,
    headers: request.headers,
    body: boundedBody,
    duplex: "half",
  } as RequestInit);
  return boundedRequest.formData();
}

export async function POST(request: Request) {
  const sessionDb = await createServerSupabase();
  const { data: { user } } = await sessionDb.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let file: File;
  let validatedImage: Buffer;
  try {
    const candidate = (await boundedFormData(request)).get("avatar");
    if (!(candidate instanceof File)) throw new Error("invalid_image");
    file = candidate;
    validatedImage = await validateAvatarImage(file);
  } catch (error) {
    if (error instanceof MultipartTooLargeError) return NextResponse.json({ error: "payload_too_large" }, { status: 413 });
    if (error instanceof Error && error.message === "image_too_large") return NextResponse.json({ error: "payload_too_large" }, { status: 413 });
    return NextResponse.json({ error: "invalid_image" }, { status: 400 });
  }

  try {
    const { avatarUrl } = await replaceTeacherAvatar({
      sessionDb,
      serviceDb: createServiceSupabase(),
      userId: user.id,
      file,
      validatedImage,
    });
    return NextResponse.json({ avatar_url: avatarUrl });
  } catch (error) {
    const code = typeof error === "object" && error !== null && "code" in error ? (error as { code?: unknown }).code : null;
    if (code === "42501") return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    console.error("POST /api/settings/avatar failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

export async function DELETE() {
  const sessionDb = await createServerSupabase();
  const { data: { user } } = await sessionDb.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  try {
    await removeTeacherAvatar({ sessionDb, serviceDb: createServiceSupabase(), userId: user.id });
    return NextResponse.json({ ok: true });
  } catch (error) {
    const code = typeof error === "object" && error !== null && "code" in error ? (error as { code?: unknown }).code : null;
    if (code === "42501") return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    console.error("DELETE /api/settings/avatar failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
