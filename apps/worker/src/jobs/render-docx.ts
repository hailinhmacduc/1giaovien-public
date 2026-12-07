import {
  Document,
  Packer,
  Paragraph,
  TextRun,
  HeadingLevel,
  Table,
  TableRow,
  TableCell,
  WidthType,
  convertMillimetersToTwip,
} from "docx";
import { parseLessonPlanCustomV1, parseLessonPlanV1, parseLessonPlanV2 } from "@soanday/ai-contracts";
import { toDocumentModelForVersion, type DocHeader, type DocumentModel, type DocBlock } from "@soanday/domain";
import { createServiceSupabase } from "../supabase.js";
import { lineRuns, type DocxImage } from "./docx-math.js";
import { loadFormImages } from "./form-images.js";

/**
 * Một đoạn văn có thể lẫn công thức toán.
 *
 * Giáo án tải lên từ .docx mang công thức trong câu dưới dạng `\(…\)`. Dùng
 * `new Paragraph({ text })` là ghi thẳng chuỗi LaTeX ra file Word, giáo viên
 * mở lên thấy `\frac{a}{b}` chình ình giữa bài.
 */
function paragraphFactory(images: ReadonlyMap<string, DocxImage>) {
  return (text: string, bold = false): Paragraph => new Paragraph({ children: lineRuns(text, bold, images) });
}

type Para = ReturnType<typeof paragraphFactory>;

/**
 * The payload enqueued onto `artifact.render` (by `POST
 * /api/lesson-plans/[id]/exports`, Task 16).
 */
export interface RenderDocxJob {
  artifactId: string;
  versionId: string;
}

const BUCKET = "artifacts";
const DOCX_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/**
 * Renders an immutable `lesson_plan_versions` row to a real `.docx` file and
 * uploads it to the private `artifacts` storage bucket, then marks the
 * `artifacts` row `ready` with its `storage_path`.
 *
 * The DOCX derives ONLY from the frozen version's `content` (via
 * `toDocumentModelForVersion`, `@soanday/domain`) — never re-formatted or
 * re-generated via an LLM, so the exported file always matches exactly what
 * was reviewed at that version. `content.schemaVersion` selects the parser
 * (`"lesson-plan-v2"` → `parseLessonPlanV2`, anything else → `parseLessonPlanV1`,
 * so older rows without the field still render), and
 * `toDocumentModelForVersion` selects the matching layout (5512 for v2).
 *
 * On ANY failure (missing rows, invalid content, storage error) the
 * `artifacts` row is marked `failed` before the error is re-thrown (so
 * BullMQ records the job failure too, and the row is never left stuck
 * `pending`).
 */
export async function renderDocx({ artifactId, versionId }: RenderDocxJob): Promise<void> {
  const db = createServiceSupabase();

  try {
    const { data: artifact, error: artifactErr } = await db
      .from("artifacts")
      .select("id, organization_id")
      .eq("id", artifactId)
      .single();
    if (artifactErr) throw artifactErr;
    if (!artifact) throw new Error(`artifacts row ${artifactId} not found`);

    const { data: version, error: versionErr } = await db
      .from("lesson_plan_versions")
      .select("content, lesson_plan_id")
      .eq("id", versionId)
      .single();
    if (versionErr) throw versionErr;
    if (!version) throw new Error(`lesson_plan_versions row ${versionId} not found`);

    const content = version.content as { schemaVersion?: unknown };
    const schemaVersion = content?.schemaVersion;
    const parsed = schemaVersion === "lesson-plan-v2"
      ? parseLessonPlanV2(version.content)
      : schemaVersion === "lesson-plan-custom-v1"
        ? parseLessonPlanCustomV1(version.content)
        : parseLessonPlanV1(version.content);
    if (!parsed.ok) {
      throw new Error(
        `lesson_plan_versions ${versionId} content failed ${String(schemaVersion ?? "lesson-plan-v1")} validation: ${parsed.errors.join("; ")}`
      );
    }
    const plan = parsed.value;

    const { data: lesson, error: lessonErr } = await db
      .from("lesson_plans")
      .select("owner_user_id")
      .eq("id", version.lesson_plan_id as string)
      .single();
    if (lessonErr) throw lessonErr;
    if (!lesson) throw new Error(`lesson_plans row ${version.lesson_plan_id} not found`);

    // Best-effort: school/teacher name come from the owner's profile, not
    // the plan itself, and are optional — a missing/absent profile row just
    // means those header lines are omitted (see `toDocumentModelForVersion`).
    const { data: profile } = await db
      .from("teacher_profiles")
      .select("full_name, school")
      .eq("user_id", lesson.owner_user_id as string)
      .maybeSingle();

    const header: DocHeader = {
      schoolName: (profile?.school as string | null) ?? undefined,
      teacherName: (profile?.full_name as string | null) ?? undefined,
      subject: plan.metadata.subject,
      grade: plan.metadata.grade,
      title: plan.metadata.title,
      durationMinutes: plan.metadata.durationMinutes,
    };

    const model = toDocumentModelForVersion(plan, header);
    // Giáo án soạn trên file tải lên: tranh trong bài nằm ở file .docx gốc.
    const images = "form" in plan
      ? await loadFormImages(db, { formId: plan.form.id, ownerUserId: lesson.owner_user_id as string, content: version.content })
      : new Map<string, DocxImage>();
    const buffer = await buildDocxBuffer(model, images);

    await ensureArtifactsBucket(db);

    const organizationId = artifact.organization_id as string;
    const storagePath = `${organizationId}/${artifactId}.docx`;
    const { error: uploadErr } = await db.storage.from(BUCKET).upload(storagePath, buffer, {
      contentType: DOCX_CONTENT_TYPE,
      upsert: true,
    });
    if (uploadErr) throw uploadErr;

    const { error: updateErr } = await db
      .from("artifacts")
      .update({ status: "ready", storage_path: storagePath })
      .eq("id", artifactId);
    if (updateErr) throw updateErr;
  } catch (err) {
    try {
      await db.from("artifacts").update({ status: "failed" }).eq("id", artifactId);
    } catch (markFailedErr) {
      console.error(`[worker] failed to mark artifact ${artifactId} failed:`, markFailedErr);
    }
    throw err;
  }
}

/**
 * Idempotently ensures the private `artifacts` storage bucket exists.
 * `createBucket` errors if the bucket is already there — that specific
 * failure is swallowed; any other error is fatal.
 */
async function ensureArtifactsBucket(db: ReturnType<typeof createServiceSupabase>): Promise<void> {
  const { error } = await db.storage.createBucket(BUCKET, { public: false });
  if (error && !/already exists/i.test(error.message)) {
    throw error;
  }
}

// ---- docx rendering: the ONLY place that imports the `docx` library. ----
// Walks the library-agnostic `DocumentModel` (`@soanday/domain`) built by
// `toDocumentModelForVersion` and produces a real .docx `Buffer`. A4 page
// size, Unicode (Vietnamese) text throughout — JS strings are UTF-16 and
// `docx` writes UTF-8 XML, so diacritics need no special handling.
// Exported for unit testing (`render-docx-v2.test.ts`) without a live DB.

export async function buildDocxBuffer(model: DocumentModel, images: ReadonlyMap<string, DocxImage> = new Map()): Promise<Buffer> {
  const children: (Paragraph | Table)[] = [];
  const para = paragraphFactory(images);

  for (const line of model.headerLines) {
    children.push(para(line, true));
  }

  for (const section of model.sections) {
    if (section.heading) {
      children.push(
        new Paragraph({ heading: HeadingLevel.HEADING_1, spacing: { before: 240 }, text: section.heading })
      );
    }
    for (const block of section.blocks) {
      children.push(...renderBlock(block, para));
    }
  }

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            size: {
              width: convertMillimetersToTwip(210),
              height: convertMillimetersToTwip(297),
            },
          },
        },
        children,
      },
    ],
  });

  return Packer.toBuffer(doc);
}

function renderBlock(block: DocBlock, para: Para): (Paragraph | Table)[] {
  if (block.kind === "paragraph") {
    return [para(block.text, block.bold === true)];
  }

  if (block.kind === "grid") {
    const columnCount = Math.max(block.header.length, ...block.rows.map((row) => row.length), 1);
    const width = Math.floor(100 / columnCount);
    const cell = (text: string, bold: boolean) =>
      new TableCell({
        width: { size: width, type: WidthType.PERCENTAGE },
        children: (text ? text.split("\n") : [""]).map((line) => para(line, bold)),
      });
    const pad = (row: string[]) => Array.from({ length: columnCount }, (_, index) => row[index] ?? "");
    const hasHeader = block.header.some((title) => title.length > 0);
    return [
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          ...(hasHeader ? [new TableRow({ tableHeader: true, children: pad(block.header).map((title) => cell(title, true)) })] : []),
          ...block.rows.map((row) => new TableRow({ children: pad(row).map((text) => cell(text, false)) })),
        ],
      }),
      new Paragraph({ text: "" }),
    ];
  }

  if (block.kind === "subheading") {
    return [new Paragraph({ heading: HeadingLevel.HEADING_2, text: block.text })];
  }

  if (block.kind === "list") {
    return block.items.map((item) => para(`• ${item}`));
  }

  return [
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: block.rows.map(
        (row) =>
          new TableRow({
            children: [
              new TableCell({
                width: { size: 30, type: WidthType.PERCENTAGE },
                children: [para(row.label, true)],
              }),
              new TableCell({
                width: { size: 70, type: WidthType.PERCENTAGE },
                children: row.lines.length > 0 ? row.lines.map((line) => para(line)) : [para("")],
              }),
            ],
          })
      ),
    }),
    // Small gap after each table so consecutive activities aren't glued together.
    new Paragraph({ text: "" }),
  ];
}
