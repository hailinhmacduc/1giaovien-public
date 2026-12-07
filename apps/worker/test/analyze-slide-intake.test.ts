import { createHash } from "node:crypto";

import JSZip from "jszip";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  SLIDE_LESSON_BRIEF_V1_JSON_SCHEMA,
  type AIGateway,
} from "@soanday/ai-contracts";

import {
  analyzeSlideIntake,
  type AnalyzeSlideIntakeDependencies,
  type ClaimedSlideIntake,
} from "../src/jobs/analyze-slide-intake.js";

const INTAKE_ID = "11111111-1111-4111-8111-111111111111";
const TOKEN = "22222222-2222-4222-8222-222222222222";
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

const VALID_BRIEF = {
  schemaVersion: "slide-lesson-brief-v1",
  title: "Phân số bằng nhau",
  gradeLabel: "Lớp 4",
  subjectLabel: "Toán",
  durationMinutes: 35,
  objectives: ["Nhận biết hai phân số bằng nhau"],
  focusPoints: ["Nhân hoặc chia cả tử và mẫu cho cùng một số"],
  activities: [
    {
      id: "warmup",
      title: "Khởi động",
      purpose: "Gợi nhớ phân số",
      teacherActions: ["Nêu tình huống"],
      studentActions: ["Quan sát và trả lời"],
      minutes: 5,
    },
    {
      id: "practice",
      title: "Luyện tập",
      purpose: "Củng cố",
      teacherActions: ["Giao bài tập"],
      studentActions: ["Làm bài và giải thích"],
      minutes: 30,
    },
  ],
  uncertainties: [],
};

function claimed(bytes: Buffer, mimeType = "text/plain"): ClaimedSlideIntake {
  return {
    id: INTAKE_ID,
    organizationId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    ownerUserId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    storagePath: `source/${INTAKE_ID}`,
    mimeType,
    sizeBytes: bytes.byteLength,
    contentSha256: createHash("sha256").update(bytes).digest("hex"),
    processingToken: TOKEN,
  };
}

function dependencies(
  bytes: Buffer,
  overrides: Partial<AnalyzeSlideIntakeDependencies> = {},
): AnalyzeSlideIntakeDependencies {
  const gateway = {
    generateStructured: vi.fn().mockResolvedValue(VALID_BRIEF),
  } as unknown as AIGateway;
  return {
    claim: vi.fn().mockResolvedValue(claimed(bytes)),
    download: vi.fn().mockResolvedValue(bytes),
    persistReady: vi.fn().mockResolvedValue(undefined),
    persistFailure: vi.fn().mockResolvedValue(undefined),
    gateway,
    logUsage: vi.fn().mockResolvedValue(undefined),
    randomUuid: vi.fn().mockReturnValue(TOKEN),
    provider: "fake",
    ...overrides,
  };
}

async function validDocx(): Promise<Buffer> {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", "<Types />");
  zip.file(
    "word/document.xml",
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Giáo án phân số</w:t></w:r></w:p></w:body></w:document>',
  );
  return Buffer.from(await zip.generateAsync({ type: "uint8array" }));
}

describe("analyzeSlideIntake", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("short-circuits when queued compare-and-set cannot claim the intake", async () => {
    const deps = dependencies(Buffer.from("Giáo án"), { claim: vi.fn().mockResolvedValue(null) });
    await analyzeSlideIntake({ intakeId: INTAKE_ID }, deps);
    expect(deps.download).not.toHaveBeenCalled();
    expect(deps.gateway.generateStructured).not.toHaveBeenCalled();
  });

  it.each([
    ["PDF", "application/pdf", Buffer.from("%PDF-1.4\nBT (Giao an phan so) Tj ET\n%%EOF", "latin1"), "Giao"],
    ["TXT", "text/plain", Buffer.from("Giáo án\n\nHoạt động luyện tập", "utf8"), "Giáo"],
  ])("extracts a text %s and persists only validated analysis", async (_label, mimeType, bytes, expectedText) => {
    const deps = dependencies(bytes, { claim: vi.fn().mockResolvedValue(claimed(bytes, mimeType)) });
    await analyzeSlideIntake({ intakeId: INTAKE_ID }, deps);
    expect(deps.gateway.generateStructured).toHaveBeenCalledWith(
      "planner",
      expect.objectContaining({ task: "analyze_slide_lesson_intake" }),
      SLIDE_LESSON_BRIEF_V1_JSON_SCHEMA,
    );
    expect(deps.persistReady).toHaveBeenCalledWith(
      INTAKE_ID,
      TOKEN,
      expect.stringContaining(expectedText),
      VALID_BRIEF,
    );
  });

  it("extracts a real DOCX package", async () => {
    const bytes = await validDocx();
    const deps = dependencies(bytes, { claim: vi.fn().mockResolvedValue(claimed(bytes, DOCX)) });
    await analyzeSlideIntake({ intakeId: INTAKE_ID }, deps);
    expect(deps.persistReady).toHaveBeenCalledWith(
      INTAKE_ID,
      TOKEN,
      expect.stringContaining("Giáo án phân số"),
      VALID_BRIEF,
    );
  });

  it("keeps DOCX math as \\(…\\) instead of flattening OMML away", async () => {
    const zip = new JSZip();
    zip.file(
      "word/document.xml",
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
        '<w:p><w:r><w:t>Từ </w:t></w:r><m:oMath><m:f><m:num><m:r><m:t>a</m:t></m:r></m:num><m:den><m:r><m:t>b</m:t></m:r></m:den></m:f></m:oMath>' +
        '<w:r><w:t> suy ra </w:t></w:r><m:oMath><m:f><m:num><m:r><m:t>a+c</m:t></m:r></m:num><m:den><m:r><m:t>b+d</m:t></m:r></m:den></m:f></m:oMath></w:p>' +
        "</w:body></w:document>",
    );
    const bytes = Buffer.from(await zip.generateAsync({ type: "uint8array" }));
    const deps = dependencies(bytes, { claim: vi.fn().mockResolvedValue(claimed(bytes, DOCX)) });
    await analyzeSlideIntake({ intakeId: INTAKE_ID }, deps);
    expect(deps.persistReady).toHaveBeenCalledWith(
      INTAKE_ID,
      TOKEN,
      expect.stringContaining("\\(\\frac{a}{b}\\)"),
      VALID_BRIEF,
    );
    expect(deps.persistReady).toHaveBeenCalledWith(
      INTAKE_ID,
      TOKEN,
      expect.stringContaining("\\(\\frac{a+c}{b+d}\\)"),
      VALID_BRIEF,
    );
  });

  it("normalizes model math delimiters ($…$, \\[…\\]) to \\(…\\) before persisting", async () => {
    const brief = {
      ...VALID_BRIEF,
      focusPoints: ["Từ $\\frac{a}{b}=\\frac{c}{d}$ suy ra \\[\\frac{a}{b}=\\frac{a+c}{b+d}\\]"],
    };
    const gateway = { generateStructured: vi.fn().mockResolvedValue(brief) } as unknown as AIGateway;
    const deps = dependencies(Buffer.from("Giáo án"), { gateway });
    await analyzeSlideIntake({ intakeId: INTAKE_ID }, deps);
    const persisted = (deps.persistReady as ReturnType<typeof vi.fn>).mock.calls[0]?.[3] as typeof VALID_BRIEF;
    expect(persisted.focusPoints[0]).toBe(
      "Từ \\(\\frac{a}{b}=\\frac{c}{d}\\) suy ra \\(\\frac{a}{b}=\\frac{a+c}{b+d}\\)",
    );
  });

  it("rejects size or SHA-256 drift before extraction", async () => {
    const bytes = Buffer.from("Giáo án");
    const deps = dependencies(bytes, {
      claim: vi.fn().mockResolvedValue({ ...claimed(bytes), sizeBytes: bytes.byteLength + 1 }),
    });
    await expect(analyzeSlideIntake({ intakeId: INTAKE_ID }, deps)).rejects.toMatchObject({
      code: "source_mismatch",
    });
    expect(deps.persistFailure).toHaveBeenCalledWith(INTAKE_ID, TOKEN, "source_mismatch");
    expect(deps.gateway.generateStructured).not.toHaveBeenCalled();
  });

  it("maps image-only PDF and bounded document overflows to stable errors", async () => {
    const image = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Length 4 /Filter /DCTDecode >>\nstream\nxxxx\nendstream\nendobj\n%%EOF");
    const scanned = dependencies(image, { claim: vi.fn().mockResolvedValue(claimed(image, "application/pdf")) });
    await expect(analyzeSlideIntake({ intakeId: INTAKE_ID }, scanned)).rejects.toMatchObject({
      code: "scanned_pdf_unsupported",
    });

    const bytes = Buffer.from("x");
    const tooManyPages = dependencies(bytes, {
      extractPages: vi.fn().mockResolvedValue(Array.from({ length: 81 }, (_, index) => ({
        pageNumber: index + 1,
        text: "x",
      }))),
    });
    await expect(analyzeSlideIntake({ intakeId: INTAKE_ID }, tooManyPages)).rejects.toMatchObject({
      code: "document_too_long",
    });

    const tooManyChars = dependencies(bytes, {
      extractPages: vi.fn().mockResolvedValue([{ pageNumber: 1, text: "x".repeat(120_001) }]),
    });
    await expect(analyzeSlideIntake({ intakeId: INTAKE_ID }, tooManyChars)).rejects.toMatchObject({
      code: "document_too_long",
    });
  });

  it("repairs invalid model output once with parser errors", async () => {
    const bytes = Buffer.from("Giáo án phân số");
    const gateway = {
      generateStructured: vi.fn()
        .mockResolvedValueOnce({ title: "sai schema" })
        .mockResolvedValueOnce(VALID_BRIEF),
    } as unknown as AIGateway;
    const deps = dependencies(bytes, { gateway });
    await analyzeSlideIntake({ intakeId: INTAKE_ID }, deps);
    expect(gateway.generateStructured).toHaveBeenNthCalledWith(
      1,
      "planner",
      expect.objectContaining({ task: "analyze_slide_lesson_intake" }),
      SLIDE_LESSON_BRIEF_V1_JSON_SCHEMA,
    );
    expect(gateway.generateStructured).toHaveBeenNthCalledWith(
      2,
      "planner",
      expect.objectContaining({ previousOutputErrors: expect.any(Array) }),
      SLIDE_LESSON_BRIEF_V1_JSON_SCHEMA,
    );
  });

  it("fails invalid repair without persisting or logging raw provider output", async () => {
    const secret = "RAW_PROVIDER_SECRET_MUST_NOT_PERSIST";
    const bytes = Buffer.from("Giáo án phân số");
    const gateway = {
      generateStructured: vi.fn().mockResolvedValue({ secret }),
    } as unknown as AIGateway;
    const deps = dependencies(bytes, { gateway });
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(analyzeSlideIntake({ intakeId: INTAKE_ID }, deps)).rejects.toMatchObject({
      code: "analysis_invalid",
    });
    expect(gateway.generateStructured).toHaveBeenCalledTimes(2);
    expect(deps.persistReady).not.toHaveBeenCalled();
    expect(deps.persistFailure).toHaveBeenCalledWith(INTAKE_ID, TOKEN, "analysis_invalid");
    expect(JSON.stringify(log.mock.calls)).not.toContain(secret);
    expect(JSON.stringify((deps.persistFailure as ReturnType<typeof vi.fn>).mock.calls)).not.toContain(secret);
  });

  it("maps provider failure to analysis_failed and logs only safe usage", async () => {
    const bytes = Buffer.from("Giáo án phân số");
    const gateway = {
      generateStructured: vi.fn().mockRejectedValue(new Error("provider secret response")),
    } as unknown as AIGateway;
    const deps = dependencies(bytes, { gateway });
    await expect(analyzeSlideIntake({ intakeId: INTAKE_ID }, deps)).rejects.toMatchObject({
      code: "analysis_failed",
    });
    expect(deps.persistFailure).toHaveBeenCalledWith(INTAKE_ID, TOKEN, "analysis_failed");
    expect(deps.logUsage).toHaveBeenCalledWith(false, gateway, expect.objectContaining({ id: INTAKE_ID }));
  });
});
