import { z } from "zod";

/**
 * AI Slide Canvas — the model designs every slide itself as HTML/CSS (the
 * way Gemini Canvas does) instead of filling slots in a fixed template.
 * The worker sanitizes the HTML before it is stored; these schemas only
 * bound the raw model output so a runaway or truncated answer is rejected
 * before anything touches it.
 */
export const AI_SLIDE_TASKS = {
  design: "design_ai_slide_deck",
  redesign: "redesign_ai_slide",
} as const;

export const AI_SLIDE_MIN_SLIDES = 4;
export const AI_SLIDE_MAX_SLIDES = 20;
export const AI_SLIDE_MAX_HTML = 20_000;

const imageRequestSchema = z.object({
  prompt: z.string().trim().min(3).max(600),
  aspect: z.enum(["square", "portrait", "landscape"]).default("square"),
});

const slideSchema = z.object({
  html: z.string().trim().min(1).max(AI_SLIDE_MAX_HTML),
  notes: z.string().max(3000).default(""),
  image: imageRequestSchema.nullable().optional().transform((value) => value ?? null),
});

const imageStyleSchema = z.string().trim().max(500).optional().transform((value) => value || undefined);

export const aiSlideDraftV1Schema = z.object({
  title: z.string().trim().min(1).max(300),
  imageStyle: imageStyleSchema,
  theme: z.object({ css: z.string().max(40_000).default("") }),
  slides: z.array(slideSchema).min(AI_SLIDE_MIN_SLIDES).max(AI_SLIDE_MAX_SLIDES),
});

export const aiSlideRedesignV1Schema = slideSchema.extend({ imageStyle: imageStyleSchema });

export type AiSlideImageRequest = z.infer<typeof imageRequestSchema>;
export type AiSlideDraftSlide = z.infer<typeof slideSchema>;
export type AiSlideDraftV1 = z.infer<typeof aiSlideDraftV1Schema>;
export type AiSlideRedesignV1 = z.infer<typeof aiSlideRedesignV1Schema>;

type ParseResult<T> = { ok: true; value: T } | { ok: false; errors: string[] };

function toResult<T>(parsed: z.SafeParseReturnType<unknown, T>): ParseResult<T> {
  if (parsed.success) return { ok: true, value: parsed.data };
  return { ok: false, errors: parsed.error.issues.map((issue) => `${issue.path.join("/")}: ${issue.message}`) };
}

export function parseAiSlideDraftV1(input: unknown): ParseResult<AiSlideDraftV1> {
  return toResult(aiSlideDraftV1Schema.safeParse(input));
}

export function parseAiSlideRedesignV1(input: unknown): ParseResult<AiSlideRedesignV1> {
  return toResult(aiSlideRedesignV1Schema.safeParse(input));
}

const IMAGE_JSON_SCHEMA = {
  type: ["object", "null"],
  properties: {
    prompt: { type: "string", description: "English description of WHAT the illustration shows (subject, characters, setting). No art style words; no text in the picture." },
    aspect: { type: "string", enum: ["square", "portrait", "landscape"] },
  },
  required: ["prompt", "aspect"],
};

const SLIDE_JSON_SCHEMA = {
  type: "object",
  properties: {
    html: { type: "string", description: "Inner HTML of one 1280x720 slide (no <section class=slide> wrapper)." },
    notes: { type: "string", description: "Lời giảng ngắn cho giáo viên (tiếng Việt)." },
    image: IMAGE_JSON_SCHEMA,
  },
  required: ["html", "notes", "image"],
};

export const AI_SLIDE_DRAFT_V1_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    title: { type: "string" },
    imageStyle: { type: "string", description: "ONE English art-style description shared by every illustration in the deck." },
    theme: { type: "object", properties: { css: { type: "string" } }, required: ["css"] },
    slides: { type: "array", minItems: AI_SLIDE_MIN_SLIDES, maxItems: AI_SLIDE_MAX_SLIDES, items: SLIDE_JSON_SCHEMA },
  },
  required: ["title", "imageStyle", "theme", "slides"],
};

export const AI_SLIDE_REDESIGN_V1_JSON_SCHEMA: Record<string, unknown> = {
  ...SLIDE_JSON_SCHEMA,
  properties: {
    ...SLIDE_JSON_SCHEMA.properties,
    imageStyle: { type: "string", description: "Only when input.imageStyle is empty: the deck's shared art style, read from input.otherImages." },
  },
};

const SHARED_DESIGN_RULES = `KHUNG VÀ KỸ THUẬT (bắt buộc):
- Mỗi slide là một khung cố định 1280×720px. Trình chiếu đặt nội dung "html" của bạn vào trong <section class="slide"> — KHÔNG tự viết thẻ <section class="slide">, <html>, <body>, <head>, <style>, <script>.
- Chỉ HTML + CSS. Không JavaScript, không thuộc tính on*, không <iframe>, <form>, <video>. Không ảnh ngoài, không url() trỏ ra ngoài.
- CSS dùng chung đặt ở "theme.css". Dòng ĐẦU TIÊN của theme.css là @import Google Fonts có tiếng Việt (Be Vietnam Pro, Lexend, Nunito, Baloo 2, Quicksand, Montserrat, Roboto Slab…). Khai báo .slide { width:1280px; height:720px; overflow:hidden; box-sizing:border-box; padding:56px 72px; } cùng nền, màu, font. Dùng biến màu :root và các class tái dùng (card, badge, formula-box, step…).
- Style riêng từng slide viết inline (style="...") hoặc class trong theme.css.
- Chữ đủ to để học sinh ngồi cuối lớp đọc được: tiêu đề ≥ 44px, chữ thân ≥ 26px, chú thích ≥ 20px. Tối đa khoảng 60 chữ mỗi slide. Không được tràn khỏi 1280×720.
- Công thức toán/lý/hoá viết LaTeX trong \\( ... \\) (chỉ dạng này; KaTeX sẽ dựng). Hoá học dùng \\ce{...} bên trong \\( \\).
- Tranh minh hoạ: nếu slide cần tranh, đặt ĐÚNG MỘT thẻ <img data-img alt="..."> có kích thước rõ ràng (vd style="width:420px;height:420px;object-fit:contain") và điền "image": {"prompt": mô tả tranh bằng tiếng Anh, "aspect": "square"|"portrait"|"landscape"}. "image.prompt" chỉ tả NỘI DUNG tranh (ai, làm gì, ở đâu, thời đại, trang phục) — KHÔNG ghi phong cách vẽ, vì phong cách chung của cả bộ ("imageStyle") được ghép tự động vào mọi tranh. Nhân vật/bối cảnh xuất hiện ở nhiều tranh phải tả giống hệt nhau (tuổi, trang phục, kiểu tóc). Tranh KHÔNG có chữ. Slide không cần tranh thì "image": null. Cả bộ tối đa 8 tranh.

THIẾT KẾ:
- Như một nhà thiết kế chuyên nghiệp (chất lượng Gemini Canvas, Gamma): bố cục rõ ràng, khoảng trắng thoáng, phân cấp chữ mạnh, màu hài hoà theo môn học và lứa tuổi.
- Mỗi slide chọn bố cục hợp nội dung: chia 2 cột chữ–tranh, thẻ (card) cho các ý song song, sơ đồ bước có số, hộp công thức nổi bật, cột "Đề bài / Lời giải", câu hỏi lớn giữa slide, bảng so sánh… Không lặp một bố cục cho nhiều slide liền nhau.
- Tiểu học: màu tươi, bo tròn, font tròn trịa, nhiều tranh. THCS/THPT: gọn gàng, trang nhã, ít trang trí.

NỘI DUNG:
- Viết cho HỌC SINH đọc trên màn chiếu, không phải ghi chú cho giáo viên. Lời giảng cho giáo viên đặt ở "notes".
- Đúng mạch bài dạy: bìa → mục tiêu → khởi động → hình thành kiến thức → ví dụ → luyện tập → vận dụng → tổng kết/dặn dò.
- Giữ NGUYÊN VĂN mọi số liệu, công thức, ví dụ, đáp án của nguồn. Không bịa kiến thức, không bịa tên trường, logo, số điện thoại, email.
- Tiếng Việt có dấu chuẩn.`;

export const AI_SLIDE_DESIGN_GUIDE = `Bạn là nhà thiết kế slide bài giảng hàng đầu cho giáo viên Việt Nam. Từ nguồn bài dạy (giáo án JSON hoặc chữ trích từ file giáo viên tải lên) và yêu cầu của giáo viên, hãy thiết kế TRỌN BỘ slide trình chiếu trên lớp.

${SHARED_DESIGN_RULES}

PHONG CÁCH TRANH ("imageStyle"): chọn MỘT phong cách vẽ cho CẢ BỘ, viết bằng tiếng Anh (chất liệu, nét, bảng màu, nền, không khí), hợp môn học, lứa tuổi và yêu cầu giáo viên. Gợi ý: tiểu học → "flat vector illustration, cute rounded characters, bright pastel colors, plain white background"; văn học/lịch sử → tranh màu nước/khắc gỗ/ký hoạ hợp thời đại tác phẩm; khoa học → "clean modern flat illustration, soft colors, plain white background". Mọi tranh trong bộ sẽ vẽ theo đúng phong cách này.

SỐ SLIDE: theo yêu cầu của giáo viên nếu có; không thì 10–14 slide (tối thiểu ${AI_SLIDE_MIN_SLIDES}, tối đa ${AI_SLIDE_MAX_SLIDES}).
YÊU CẦU CỦA GIÁO VIÊN ("teacherPrompt") được ưu tiên hơn các gợi ý phong cách ở trên, nhưng không được phá quy tắc kỹ thuật.
Nếu input có "repair": bản trước bị từ chối vì các lỗi trong "repair.errors" — sửa đúng các lỗi đó và trả lại TOÀN BỘ JSON.

Trả về DUY NHẤT một object JSON: {"title": "...", "imageStyle": "...", "theme": {"css": "..."}, "slides": [{"html": "...", "notes": "...", "image": null | {"prompt": "...", "aspect": "..."}}]}`;

export const AI_SLIDE_REDESIGN_GUIDE = `Bạn là nhà thiết kế slide bài giảng. Giáo viên muốn làm lại MỘT slide trong bộ slide có sẵn. Input có "themeCss" (CSS dùng chung của bộ — giữ đúng phong cách này, dùng lại class của nó), "currentSlide" (html hiện tại), "neighbors" (tiêu đề slide trước/sau), "instruction" (lời dặn của giáo viên, có thể trống), "source" (nguồn bài dạy), "imageStyle" (phong cách tranh chung của bộ, có thể trống) và "otherImages" (mô tả các tranh khác trong bộ).

${SHARED_DESIGN_RULES}

Làm theo lời dặn của giáo viên; nếu không có lời dặn thì thiết kế lại slide đẹp hơn, rõ hơn, cùng nội dung.
TRANH PHẢI ĐỒNG BỘ VỚI CẢ BỘ: phong cách vẽ đã cố định, bạn KHÔNG được đổi. Nhân vật/bối cảnh đã có trong "otherImages" phải tả giống hệt (tuổi, trang phục, kiểu tóc, thời đại). Nếu "imageStyle" trống (bộ slide cũ): điền trường "imageStyle" = phong cách vẽ chung rút ra từ "otherImages" (tiếng Anh, chỉ phần phong cách: chất liệu, nét, bảng màu, nền), và "image.prompt" chỉ tả nội dung.
Trả về DUY NHẤT một object JSON: {"html": "...", "notes": "...", "image": null | {"prompt": "...", "aspect": "..."}, "imageStyle"?: "..."}`;
