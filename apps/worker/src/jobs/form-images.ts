import type { SupabaseClient } from "@supabase/supabase-js";
import JSZip from "jszip";
import { IMAGE_TOKEN_SOURCE } from "@soanday/domain";
import type { DocxImage } from "./docx-math.js";

const BUCKET = "materials";
const MAX_DOCX_BYTES = 40 * 1024 * 1024;

const TYPES: Record<string, DocxImage["type"]> = { png: "png", jpg: "jpg", jpeg: "jpg", gif: "gif", bmp: "bmp" };

/**
 * Tranh trong giáo án soạn trên file giáo viên tải lên, lấy từ chính file .docx
 * gốc để nhúng lại vào bản xuất Word.
 *
 * Chỉ đọc form thuộc đúng chủ giáo án. Mọi trục trặc (form đã mất file, file
 * hỏng) đều trả về rỗng: bản xuất vẫn ra, chỗ tranh ghi "[hình]", chứ không để
 * một bức ảnh làm hỏng cả file giáo viên cần nộp.
 */
export async function loadFormImages(
  db: SupabaseClient,
  args: { formId: string | null; ownerUserId: string; content: unknown },
): Promise<Map<string, DocxImage>> {
  const images = new Map<string, DocxImage>();
  if (!args.formId) return images;
  const names = new Set<string>();
  for (const match of JSON.stringify(args.content).matchAll(new RegExp(IMAGE_TOKEN_SOURCE, "gu"))) {
    if (match[1]) names.add(match[1]);
  }
  if (names.size === 0) return images;

  try {
    const { data, error } = await db
      .from("lesson_forms")
      .select("source_storage_path, owner_user_id")
      .eq("id", args.formId)
      .maybeSingle();
    const row = data as { source_storage_path: string; owner_user_id: string } | null;
    if (error || !row || row.owner_user_id !== args.ownerUserId) return images;
    const { data: file, error: downloadError } = await db.storage.from(BUCKET).download(row.source_storage_path);
    if (downloadError || !file || file.size > MAX_DOCX_BYTES) return images;
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    for (const name of names) {
      const type = TYPES[/\.([a-z0-9]+)$/iu.exec(name)?.[1]?.toLowerCase() ?? ""];
      const entry = zip.file(`word/media/${name}`);
      if (type && entry) images.set(name, { type, data: await entry.async("uint8array") });
    }
  } catch (error) {
    console.error(`[worker] render-docx: could not load images of lesson form ${args.formId}`, error);
  }
  return images;
}
