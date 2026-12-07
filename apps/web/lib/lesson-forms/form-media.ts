import type { SupabaseClient } from "@supabase/supabase-js";
import JSZip from "jszip";
import { imageContentType, listDocxDrawingTokens } from "@soanday/domain";

/**
 * Ảnh trong giáo án tải lên: đọc thẳng từ file .docx gốc trong kho `materials`.
 *
 * Không chép ảnh ra kho riêng — file gốc đã có sẵn, đọc lại rẻ hơn và không
 * lệch nhau. Mỗi lượt mở trình soạn gọi vài ảnh liền nhau nên giữ vài file vừa
 * mở trong bộ nhớ, khỏi tải lại cả file .docx cho từng ảnh.
 */

const BUCKET = "materials";
const CACHE_ENTRIES = 8;
const CACHE_TTL_MS = 10 * 60_000;
const MAX_DOCX_BYTES = 40 * 1024 * 1024;

export class FormMediaError extends Error {
  constructor(readonly code: "not_found" | "unsupported_media", readonly status: number) {
    super(code);
    this.name = "FormMediaError";
  }
}

const cache = new Map<string, { zip: JSZip; at: number }>();

async function openFormDocx(args: { db: SupabaseClient; service: SupabaseClient; userId: string; formId: string }): Promise<JSZip> {
  // Phiên của giáo viên (RLS chủ sở hữu) quyết định có được xem hay không; form
  // đã xoá mềm vẫn đọc được, vì giáo án soạn từ nó vẫn cần ảnh.
  const { data, error } = await args.db
    .from("lesson_forms")
    .select("source_storage_path, source_mime_type")
    .eq("id", args.formId)
    .eq("owner_user_id", args.userId)
    .maybeSingle();
  if (error) throw error;
  const row = data as { source_storage_path: string; source_mime_type: string } | null;
  if (!row || !row.source_mime_type.includes("wordprocessingml")) throw new FormMediaError("not_found", 404);

  const key = `${args.formId}:${row.source_storage_path}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.zip;

  const { data: file, error: downloadError } = await args.service.storage.from(BUCKET).download(row.source_storage_path);
  if (downloadError || !file) throw new FormMediaError("not_found", 404);
  if (file.size > MAX_DOCX_BYTES) throw new FormMediaError("unsupported_media", 415);
  const zip = await JSZip.loadAsync(await file.arrayBuffer());

  cache.set(key, { zip, at: Date.now() });
  while (cache.size > CACHE_ENTRIES) cache.delete(cache.keys().next().value!);
  return zip;
}

export async function getFormImage(args: { db: SupabaseClient; service: SupabaseClient; userId: string; formId: string; name: string }) {
  const contentType = imageContentType(args.name);
  if (!contentType || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/u.test(args.name)) throw new FormMediaError("unsupported_media", 415);
  const zip = await openFormDocx(args);
  const entry = zip.file(`word/media/${args.name}`);
  if (!entry) throw new FormMediaError("not_found", 404);
  return { data: await entry.async("uint8array"), contentType };
}

/** Dấu hình của mọi hình vẽ trong file gốc, theo thứ tự — để vá giáo án cũ chỉ có `[hình]`. */
export async function listFormImageTokens(args: { db: SupabaseClient; service: SupabaseClient; userId: string; formId: string }): Promise<string[]> {
  const zip = await openFormDocx(args);
  const documentXml = await zip.file("word/document.xml")?.async("string");
  if (!documentXml) return [];
  const relsXml = await zip.file("word/_rels/document.xml.rels")?.async("string") ?? "";
  return listDocxDrawingTokens(documentXml, relsXml);
}
