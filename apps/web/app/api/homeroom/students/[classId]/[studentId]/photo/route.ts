import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../../../lib/supabase/service.js";
import { getStudentProfile } from "../../../../../../../lib/homeroom/students.js";
import { replaceStudentPhoto, validateStudentPhoto } from "../../../../../../../lib/homeroom/student-photos.js";
import { HomeroomNotFoundError } from "../../../../../../../lib/homeroom/errors.js";

const MAX_MULTIPART_BYTES = 5 * 1024 * 1024 + 64 * 1024;

class MultipartTooLargeError extends Error {}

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

function managerRpcResponse(error: unknown) {
  const code = typeof error === "object" && error !== null && "code" in error
    ? (error as { code?: unknown }).code
    : null;
  if (code === "42501") return NextResponse.json({ error: "forbidden" }, { status: 403 });
  if (code === "P0002") return NextResponse.json({ error: "not_found" }, { status: 404 });
  return null;
}

export async function POST(request: Request, { params }: { params: Promise<{ classId: string; studentId: string }> }) {
  const { classId, studentId } = await params;
  const sessionDb = await createServerSupabase();
  const { data: { user } } = await sessionDb.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  try {
    await getStudentProfile(sessionDb, classId, studentId);
  } catch (error) {
    if (error instanceof HomeroomNotFoundError) return NextResponse.json({ error: "not_found" }, { status: 404 });
    console.error("POST student photo profile lookup failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }

  try {
    const { error } = await sessionDb.rpc("homeroom_preflight_student_photo_update", {
      p_class_id: classId,
      p_student_id: studentId,
    });
    if (error) throw error;
  } catch (error) {
    const response = managerRpcResponse(error);
    if (response) return response;
    console.error("POST student photo preflight failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }

  let file: File;
  let validatedPhoto;
  try {
    const candidate = (await boundedFormData(request)).get("photo");
    if (!(candidate instanceof File)) throw new Error("invalid_image");
    file = candidate;
    validatedPhoto = await validateStudentPhoto(file);
  } catch (error) {
    if (error instanceof MultipartTooLargeError) return NextResponse.json({ error: "payload_too_large" }, { status: 413 });
    return NextResponse.json({ error: "invalid_image" }, { status: 400 });
  }

  try {
    const result = await replaceStudentPhoto({
      sessionDb,
      serviceDb: createServiceSupabase(),
      classId,
      studentId,
      file,
      validatedPhoto,
    });
    return NextResponse.json({ photo_url: result.photoUrl });
  } catch (error) {
    const response = managerRpcResponse(error);
    if (response) return response;
    console.error("POST student photo failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
