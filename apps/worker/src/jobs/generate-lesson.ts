import type { SupabaseClient } from "@supabase/supabase-js";
import {
  buildCustomPlanFillInput,
  createGateway,
  CUSTOM_PLAN_FILL_JSON_SCHEMA,
  GROUNDED_LESSON_PLAN_V2_DRAFT_JSON_SCHEMA,
  mergeCustomPlanFill,
  parseLessonPlanCustomV1,
  InvalidModelOutputError,
  parseGroundedLessonPlanV2Draft,
  parseLessonPlanV2,
  parsePlannerOutline,
  PLANNER_OUTLINE_JSON_SCHEMA,
  type AIGateway,
  type LessonPlanV2,
  type PlannerOutline,
} from "@soanday/ai-contracts";
import {
  analyzeGroundedClaimEvidence,
  GROUNDED_FORMULA_EVIDENCE_KINDS,
  GROUNDED_VISUAL_EVIDENCE_KINDS,
  GroundingContractError,
  hydrateGroundedCitations,
  parseGroundingPackV1,
  parseLessonOutcomeSelections,
  parseSampleFormInputConfig,
  parseTextbookScopeV1,
  textbookLessonTitlesMatch,
  toModelGroundingCatalog,
  filterTeachableEvidence,
  sanitizeLessonPlanV2ForTeacher,
  validateGroundedRefs,
  type GroundingPackV1,
} from "@soanday/domain";
import { createServiceSupabase } from "../supabase.js";
import { refundLessonGenerationQuota } from "../billing.js";
import { gatewayUsage, logAiUsage } from "../ai-usage.js";
import { persistCompletedVersion } from "../persistence.js";
import { enqueueQualityCheck } from "../queues.js";
import { retrieveTextbookContext } from "../rag/retrieve-textbook-context.js";
import {
  buildFreeformContextPack,
  buildFreeformSourceSnapshot,
  materializeFreeformPlan,
  advancedSettingsInstruction,
  normalizeAdvancedLessonSettings,
  type AdvancedLessonSettings,
} from "./freeform-lesson.js";
import { buildGroundedTextOnlyFallback } from "./grounded-lesson-fallback.js";
import { plannerInstructionForDuration, withPeriods } from "./lesson-shape.js";

/**
 * The payload enqueued by the web app (`startGeneration`, Task 10) onto
 * `lesson.generate`. `jobId` is the `generation_runs.id` for this run.
 */
export interface RunGenerationJob {
  jobId: string;
  organizationId: string;
  userId: string;
  lessonPlanId: string;
  idempotencyKey: string;
  /** Immutable source snapshot resolved by the authenticated web preflight. */
  groundingPack?: GroundingPackV1;
  /** BullMQ retry metadata; omitted by direct callers/tests. */
  attemptsMade?: number;
  maxAttempts?: number;
}

interface LessonInputConfig {
  /** New shape: outcomes tagged by source (curriculum/ai/manual), text inline. */
  outcomes?: unknown;
  /** Legacy shape: ids referencing curriculum_outcomes (older drafts only). */
  outcomeIds?: string[];
  textbookScope?: unknown;
  topic?: string;
  /** Freeform mode only: the teacher's free-text description of the lesson. */
  description?: string;
  additionalRequirements?: string;
  difficultyLevel?: string;
  advancedSettings?: unknown;
}

export interface RunGenerationDependencies {
  db?: SupabaseClient;
  gateway?: AIGateway;
  retrieveGroundingPack?: typeof retrieveTextbookContext;
  enqueueQuality?: typeof enqueueQualityCheck;
  /** Injectable for tests; production uses the run-scoped billing RPC. */
  refundFailedQuota?: (generationRunId: string) => Promise<unknown>;
}

export class GenerationGroundingError extends Error {
  constructor(readonly code: "needs_sgk_source" | "invalid_sgk_citation", options?: ErrorOptions) {
    super(code, options);
    this.name = "GenerationGroundingError";
  }
}

/**
 * Orchestrates one lesson generation: retrieve grounding → plan → write →
 * validate (+ one repair) → persist an immutable version → enqueue quality.
 *
 * The `generation_runs` row (created `queued` by the web app) is advanced
 * through `retrieving → planning → generating → validating → completed`, and
 * every AI call is logged to `ai_usage_events`.
 *
 * Idempotent: a run whose `generation_runs.status` is already `completed`
 * short-circuits, and `persistCompletedVersion` guards on the run id, so
 * invoking this twice for the same run never produces a second version.
 *
 * Failure discipline: any unexpected throw is caught, the run is marked
 * `failed` with a normalized `error_code` (never left stuck in an intermediate
 * stage), the lesson is flipped to `failed` (draft content preserved), and the
 * error is re-thrown so BullMQ records the failure.
 */
export async function runGeneration(
  job: RunGenerationJob,
  dependencies: RunGenerationDependencies = {},
): Promise<void> {
  const { jobId: runId, organizationId, userId, lessonPlanId } = job;
  const db = dependencies.db ?? createServiceSupabase();
  const gateway = dependencies.gateway ?? createGateway();
  const retrieveGroundingPack = dependencies.retrieveGroundingPack ?? retrieveTextbookContext;
  const enqueueQuality = dependencies.enqueueQuality ?? enqueueQualityCheck;
  const refundFailedQuota = dependencies.refundFailedQuota
    ?? ((generationRunId: string) => refundLessonGenerationQuota(db, generationRunId));
  const provider = process.env.AI_PROVIDER ?? "fake";

  // Once the version is committed, the generation has effectively succeeded:
  // any later error must NOT flip the lesson back to `failed` (the committed
  // version + `ready` lesson state are the source of truth).
  let persisted = false;
  // Set when the conservative text-only shell replaced the writer's output.
  // Such a version is schema-valid but not teachable, so it must NOT be billed
  // and the teacher must be told — see `settleFailedQuota` + the note below.
  let usedTextOnlyFallback = false;

  try {
    // Idempotency short-circuit: an already-completed run has nothing left to
    // do. (persistCompletedVersion also guards, but this avoids redundant AI
    // calls, usage rows, and quality re-enqueues on a repeat invocation.)
    const { data: runRow, error: runErr } = await db
      .from("generation_runs")
      .select("status")
      .eq("id", runId)
      .single();
    if (runErr) throw runErr;
    if (runRow?.status === "completed") return;

    // ---- retrieving: load the draft + its selected curriculum grounding ----
    await setStage(db, runId, "retrieving");

    const { data: lesson, error: lessonErr } = await db
      .from("lesson_plans")
      .select(
        "title, grade_id, subject_id, education_level_code, duration_minutes, input_config, working_content"
      )
      .eq("id", lessonPlanId)
      .single();
    if (lessonErr) throw lessonErr;
    if (!lesson) throw new Error(`lesson_plans row ${lessonPlanId} not found`);

    const inputConfig = (lesson.input_config ?? {}) as LessonInputConfig;
    const advancedSettings: AdvancedLessonSettings = normalizeAdvancedLessonSettings(inputConfig.advancedSettings);
    const durationMinutes = lesson.duration_minutes as number;

    const { data: subject, error: subjectErr } = await db
      .from("subjects")
      .select("name_vi")
      .eq("id", lesson.subject_id)
      .single();
    if (subjectErr) throw subjectErr;

    // Selected outcomes can come from the curriculum catalog, the AI suggester,
    // or the teacher's own typing — each tagged with a `source` in
    // input_config.outcomes, with its text stored inline (no lookup needed).
    // Older drafts predate this and stored only `outcomeIds` referencing
    // curriculum_outcomes, so fall back to resolving those.
    let outcomes: { id: string; text: string }[] = [];
    let curriculumOutcomeIds: string[] = [];
    const selections = parseLessonOutcomeSelections(inputConfig.outcomes);
    if (selections.length > 0) {
      outcomes = selections.map((s, i) => ({ id: s.refId ?? `outcome-${i}`, text: s.text_vi }));
      curriculumOutcomeIds = selections
        .filter((s) => s.source === "curriculum" && typeof s.refId === "string")
        .map((s) => s.refId as string);
    } else {
      const legacyOutcomeIds = inputConfig.outcomeIds ?? [];
      if (legacyOutcomeIds.length > 0) {
        const { data: rows, error: outcomeErr } = await db
          .from("curriculum_outcomes")
          .select("id, text_vi")
          .in("id", legacyOutcomeIds);
        if (outcomeErr) throw outcomeErr;
        outcomes = (rows ?? []).map((r) => ({ id: r.id as string, text: r.text_vi as string }));
      }
      curriculumOutcomeIds = legacyOutcomeIds;
    }

    // ---- SAMPLE FORM path: the teacher's own uploaded form, AI drafts the content ----
    // The draft already holds the blank lesson-plan-custom-v1 tree (built by
    // create-draft from the saved form). The model only returns an id → text
    // map; the tree itself is never taken from the model. No SGK grounding and
    // no quality check (its rules are written for the 5512 schema).
    let sampleForm: ReturnType<typeof parseSampleFormInputConfig> = null;
    try {
      sampleForm = parseSampleFormInputConfig(lesson.input_config);
    } catch {
      sampleForm = null;
      await markInvalidOutput(db, runId, lessonPlanId);
      await settleFailedQuota(refundFailedQuota, runId);
      return;
    }
    if (sampleForm) {
      const skeleton = parseLessonPlanCustomV1(lesson.working_content);
      if (!skeleton.ok) {
        console.error(`[worker] run ${runId}: sample form draft has no valid skeleton: ${skeleton.errors.slice(0, 5).join("; ")}`);
        await markInvalidOutput(db, runId, lessonPlanId);
        await settleFailedQuota(refundFailedQuota, runId);
        return;
      }
      const fillInput = {
        plan: skeleton.value,
        description: inputConfig.description ?? null,
        additionalRequirements: inputConfig.additionalRequirements ?? null,
        difficultyLevel: inputConfig.difficultyLevel ?? null,
        outcomes: outcomes.map((outcome) => outcome.text),
        advancedInstruction: advancedSettingsInstruction(advancedSettings),
      };

      await setStage(db, runId, "generating");
      let raw: unknown = null;
      let writerError: unknown = null;
      try {
        raw = await gateway.generateStructured<unknown>("writer", buildCustomPlanFillInput(fillInput), CUSTOM_PLAN_FILL_JSON_SCHEMA);
        await logAiUsage(db, { organizationId, userId, generationRunId: runId, provider, alias: "writer", success: true, usage: gatewayUsage(gateway) });
      } catch (error) {
        await logAiUsage(db, { organizationId, userId, generationRunId: runId, provider, alias: "writer", success: false, usage: gatewayUsage(gateway) });
        if (!(error instanceof InvalidModelOutputError)) throw error;
        writerError = error;
      }

      await setStage(db, runId, "validating");
      let merged = writerError
        ? { ok: false as const, errors: ["writer_output_invalid_json"], filledRatio: 0 }
        : mergeCustomPlanFill(skeleton.value, raw);
      if (!merged.ok) {
        try {
          raw = await gateway.generateStructured<unknown>(
            "writer",
            buildCustomPlanFillInput({ ...fillInput, repair: { errors: merged.errors.slice(0, 20) } }),
            CUSTOM_PLAN_FILL_JSON_SCHEMA,
          );
          await logAiUsage(db, { organizationId, userId, generationRunId: runId, provider, alias: "writer", success: true, usage: gatewayUsage(gateway) });
        } catch (error) {
          await logAiUsage(db, { organizationId, userId, generationRunId: runId, provider, alias: "writer", success: false, usage: gatewayUsage(gateway) });
          if (!(error instanceof InvalidModelOutputError)) throw error;
          raw = null;
        }
        merged = mergeCustomPlanFill(skeleton.value, raw);
        if (!merged.ok) {
          console.error(`[worker] run ${runId}: sample form fill invalid after repair (${Math.round(merged.filledRatio * 100)}% filled): ${merged.errors.slice(0, 5).join("; ")}`);
          await markInvalidOutput(db, runId, lessonPlanId);
          await settleFailedQuota(refundFailedQuota, runId);
          return;
        }
      }

      await persistCompletedVersion({
        lessonPlanId,
        runId,
        content: merged.value,
        sourceSnapshot: { mode: "sample_form", sampleFormId: sampleForm.sampleFormId, curriculumOutcomeIds },
      });
      persisted = true;

      const { error: doneErr } = await db
        .from("generation_runs")
        .update({ status: "completed", stage: "completed", error_code: null })
        .eq("id", runId);
      if (doneErr) throw doneErr;
      return;
    }

    // ---- FREEFORM path: no SGK source selected ----
    // A teacher without a certified textbook still gets a Công văn 5512 plan
    // authored from their title + description, with NO grounding contract. This
    // early-returns so the grounded path below runs ONLY when a scope exists
    // (its behavior is unchanged).
    if (inputConfig.textbookScope === undefined || inputConfig.textbookScope === null) {
      const freeformPack = buildFreeformContextPack({
        title: lesson.title as string,
        grade: lesson.grade_id as number,
        subject: (subject?.name_vi as string) ?? "",
        durationMinutes,
        educationLevel: lesson.education_level_code as string,
        outcomes,
        description: inputConfig.description ?? inputConfig.topic ?? null,
        additionalRequirements: inputConfig.additionalRequirements ?? null,
        difficultyLevel: inputConfig.difficultyLevel ?? null,
        advancedSettings,
      });

      // ---- planning ----
      await setStage(db, runId, "planning");
      const outlineRaw = await gateway.generateStructured<unknown>(
        "planner",
        freeformPack,
        PLANNER_OUTLINE_JSON_SCHEMA
      );
      await logAiUsage(db, { organizationId, userId, generationRunId: runId, provider, alias: "planner", success: true, usage: gatewayUsage(gateway) });
      const outlineParsed = parsePlannerOutline(outlineRaw);
      if (!outlineParsed.ok) {
        throw new Error(`planner outline invalid: ${outlineParsed.errors.join("; ")}`);
      }
      const outline = outlineParsed.value;
      const outlineSum = outline.activities.reduce((n, a) => n + a.durationMinutes, 0);
      if (outlineSum !== durationMinutes) {
        throw new Error(`planner outline duration ${outlineSum} != lesson duration ${durationMinutes}`);
      }

      // ---- generating ----
      await setStage(db, runId, "generating");
      const writerInput = {
        ...freeformPack,
        outline,
        title: freeformPack.lesson.title,
        grade: freeformPack.lesson.grade,
        durationMinutes,
      };
      let raw: unknown;
      let initialWriterError: unknown = null;
      try {
        raw = await gateway.generateStructured<unknown>(
          "writer",
          writerInput,
          GROUNDED_LESSON_PLAN_V2_DRAFT_JSON_SCHEMA
        );
        await logAiUsage(db, { organizationId, userId, generationRunId: runId, provider, alias: "writer", success: true, usage: gatewayUsage(gateway) });
      } catch (error) {
        initialWriterError = error;
        await logAiUsage(db, { organizationId, userId, generationRunId: runId, provider, alias: "writer", success: false, usage: gatewayUsage(gateway) });
      }

      // ---- validating ---- (base schema only; no grounding contract)
      await setStage(db, runId, "validating");
      let materialized = initialWriterError
        ? { ok: false as const, errors: ["writer_output_invalid_json"] }
        : materializeFreeformPlan(raw);
      if (!materialized.ok) {
        // One repair attempt for malformed structure (mirrors grounded path).
        const repairInput = {
          ...freeformPack,
          outline,
          repair: {
            errors: materialized.errors,
            invalid: initialWriterError instanceof Error ? { error: initialWriterError.message } : raw,
          },
        };
        try {
          raw = await gateway.generateStructured<unknown>(
            "writer",
            repairInput,
            GROUNDED_LESSON_PLAN_V2_DRAFT_JSON_SCHEMA
          );
          await logAiUsage(db, { organizationId, userId, generationRunId: runId, provider, alias: "writer", success: true, usage: gatewayUsage(gateway) });
        } catch (error) {
          await logAiUsage(db, { organizationId, userId, generationRunId: runId, provider, alias: "writer", success: false, usage: gatewayUsage(gateway) });
          throw error;
        }
        materialized = materializeFreeformPlan(raw);
        if (!materialized.ok) {
          await markInvalidOutput(db, runId, lessonPlanId);
          await settleFailedQuota(refundFailedQuota, runId);
          return;
        }
      }

      // Strip the model's echoes of our own field names before the version
      // becomes immutable — teachers read `assumptions` as "Lưu ý khi sử dụng"
      // and print it with the giáo án.
      const { versionId } = await persistCompletedVersion({
        lessonPlanId,
        runId,
        content: sanitizeLessonPlanV2ForTeacher(withPeriods(materialized.value, durationMinutes)),
        sourceSnapshot: buildFreeformSourceSnapshot(curriculumOutcomeIds),
      });
      persisted = true;

      const { error: doneErr } = await db
        .from("generation_runs")
        .update({ status: "completed", stage: "completed", error_code: null })
        .eq("id", runId);
      if (doneErr) throw doneErr;

      try {
        await enqueueQuality(versionId);
      } catch (enqueueErr) {
        console.error(
          `[worker] failed to enqueue quality check for version ${versionId} (run ${runId}); ` +
            `version is persisted, quality can be re-enqueued:`,
          enqueueErr
        );
      }
      return;
    }

    const groundingQuery = [lesson.title as string, inputConfig.topic ?? "", ...outcomes.map((outcome) => outcome.text)].join(" ");
    let textbookContext: GroundingPackV1;
    try {
      const requestedScope = parseTextbookScopeV1(inputConfig.textbookScope);
      // New jobs carry the exact pack that passed the web preflight. This
      // removes the publication-state race between request and worker retry.
      // Jobs queued before this deployment omit it and retain the legacy
      // resolver so rolling deploys remain backward compatible.
      textbookContext = job.groundingPack
        ? parseGroundingPackV1(job.groundingPack)
        : parseGroundingPackV1(await retrieveGroundingPack(db, {
          scope: requestedScope,
          query: groundingQuery,
          organizationId,
        }));
      assertExactScope(requestedScope, textbookContext);
    } catch (error) {
      if (error instanceof GroundingContractError || hasGroundingUnavailableCode(error)) {
        throw new GenerationGroundingError("needs_sgk_source", { cause: error });
      }
      throw error;
    }
    if (!textbookLessonTitlesMatch(lesson.title as string, textbookContext.lessonTitle)) {
      throw new GenerationGroundingError("needs_sgk_source", {
        cause: new Error("lesson_title_mismatch"),
      });
    }
    // Drop evidence that is certified-but-not-teachable (a mục lục page, a
    // browser print header). Grounding a lesson on those is worse than not
    // grounding it: the document would still say "Nguồn SGK đã kiểm chứng"
    // while nothing about the lesson reached the model. If nothing survives,
    // fail as `needs_sgk_source` so the quota is refunded and the teacher is
    // told to pick another bài or switch to "Tự soạn theo mô tả".
    const teachableEvidence = filterTeachableEvidence(textbookContext.evidence);
    if (teachableEvidence.length === 0) {
      throw new GenerationGroundingError("needs_sgk_source", {
        cause: new Error("no_teachable_evidence"),
      });
    }
    textbookContext = { ...textbookContext, evidence: teachableEvidence };

    const textbookEvidence = toModelGroundingCatalog(textbookContext);
    const groundingRefPolicy = createGroundingRefPolicy(textbookContext);
    const formulaKindInstruction = GROUNDED_FORMULA_EVIDENCE_KINDS.join("/");
    const visualKindInstruction = GROUNDED_VISUAL_EVIDENCE_KINDS.join("/");

    const contextPack = {
      lesson: {
        title: lesson.title as string,
        grade: lesson.grade_id as number,
        subject: (subject?.name_vi as string) ?? "",
        durationMinutes,
        educationLevel: lesson.education_level_code as string,
      },
      outcomes,
      textbookEvidence,
      groundingRefPolicy,
      // Capability gap vs. mis-citation. This gate exists so the model cannot
      // ATTRIBUTE a formula/figure to the selected SGK when the certified
      // package has none. When the package has zero formula (or visual) assets
      // at all, there is nothing to mis-attribute — banning the claim outright
      // just banned mathematics: a Toán 4 lesson came back as "bốn nhân ba
      // bằng mười hai" without a single digit, and Toán THPT lessons fell
      // through to the empty fallback shell. So an EMPTY list now means "you
      // may teach it, just don't credit it to the SGK"; a NON-EMPTY list keeps
      // the strict rule, because there a missing ref IS a real citation error.
      groundingInstruction:
        "Chỉ dùng `textbookEvidence` của SGK đã chọn khi phát biểu SGK viết gì. Mỗi phát biểu kiến thức, " +
        "số liệu hoặc trích dẫn lấy TỪ SGK phải gắn ref Tn/Vn tương ứng; không tự tạo ref mới và " +
        "không gán cho SGK nội dung không có trong evidence. " +
        "Trong TỪNG hoạt động: nếu nội dung/sản phẩm/cách tổ chức nhắc công thức, phương trình, biểu thức " +
        "hoặc kí hiệu toán học thì " +
        (groundingRefPolicy.formulaRefs.length === 0
          ? "sourceRefs KHÔNG cần ref công thức (bộ nguồn đã duyệt của bài này chưa số hoá công thức nào). " +
            "Bạn VẪN PHẢI trình bày đầy đủ công thức, phép tính và ví dụ bằng chữ số và kí hiệu toán học " +
            "chuẩn theo chương trình hiện hành của đúng lớp/môn — tuyệt đối KHÔNG viết số bằng chữ " +
            '(phải viết "3 + 4 = 7", không viết "ba cộng bốn bằng bảy"). ' +
            "Chỉ cần không viết rằng SGK đã chọn có sẵn công thức đó. "
          : `sourceRefs của chính hoạt động đó bắt buộc chứa ít nhất một ref có kind=${formulaKindInstruction}, ` +
            "lấy trong groundingRefPolicy.formulaRefs. ") +
        "Nếu nhắc hình, bảng, ảnh, biểu đồ, sơ đồ hoặc đồ thị thì " +
        (groundingRefPolicy.visualRefs.length === 0
          ? "không được dẫn số hiệu 'Hình 1', 'Bảng 2' của SGK (bộ nguồn chưa số hoá hình/bảng); hãy mô tả " +
            "trực quan bằng lời hoặc yêu cầu học sinh quan sát hình trong SGK theo trang đã ghi, không gắn ref. "
          : `sourceRefs bắt buộc chứa ít nhất một ref có kind=${visualKindInstruction}, lấy trong groundingRefPolicy.visualRefs. `) +
        "Nội dung bạn tự bổ sung theo chương trình phải chính xác về chuyên môn và đúng trình độ lớp.",
      // Công văn 5512 fixes the four `phase` values; how MANY activities fill
      // them depends on how many tiết the teacher picked (see `lesson-shape`).
      // Durations must still sum to `durationMinutes` — asserted right after
      // this call.
      plannerInstruction: plannerInstructionForDuration(durationMinutes),
      teacherPreferences: {
        additionalRequirements: inputConfig.additionalRequirements ?? null,
        difficultyLevel: inputConfig.difficultyLevel ?? null,
        advancedSettings,
        advancedSettingsInstruction: advancedSettingsInstruction(advancedSettings),
      },
    };

    // ---- planning ----
    await setStage(db, runId, "planning");
    const outlineRaw = await gateway.generateStructured<unknown>(
      "planner",
      contextPack,
      PLANNER_OUTLINE_JSON_SCHEMA
    );
    await logAiUsage(db, { organizationId, userId, generationRunId: runId, provider, alias: "planner", success: true, usage: gatewayUsage(gateway) });

    const outlineParsed = parsePlannerOutline(outlineRaw);
    if (!outlineParsed.ok) {
      throw new Error(`planner outline invalid: ${outlineParsed.errors.join("; ")}`);
    }
    const outline: PlannerOutline = outlineParsed.value;

    // The gateway guarantees the outline's activity durations sum to the
    // lesson duration; assert it so a broken provider fails loudly here.
    const outlineSum = outline.activities.reduce((n, a) => n + a.durationMinutes, 0);
    if (outlineSum !== durationMinutes) {
      throw new Error(
        `planner outline duration ${outlineSum} != lesson duration ${durationMinutes}`
      );
    }

    // ---- generating ----
    await setStage(db, runId, "generating");
    // Pass the lesson's title/grade/duration at the top level too so the
    // provider anchors the plan to this lesson (the fake adapter reads them).
    const writerInput = {
      ...contextPack,
      outline,
      title: contextPack.lesson.title,
      grade: contextPack.lesson.grade,
      durationMinutes,
    };
    let raw: unknown;
    let initialWriterError: unknown = null;
    try {
      raw = await gateway.generateStructured<unknown>(
        "writer",
        writerInput,
        GROUNDED_LESSON_PLAN_V2_DRAFT_JSON_SCHEMA
      );
      await logAiUsage(db, { organizationId, userId, generationRunId: runId, provider, alias: "writer", success: true, usage: gatewayUsage(gateway) });
    } catch (error) {
      initialWriterError = error;
      await logAiUsage(db, { organizationId, userId, generationRunId: runId, provider, alias: "writer", success: false, usage: gatewayUsage(gateway) });
    }

    // ---- validating (structured JSON is canonical; never coerce) ----
    await setStage(db, runId, "validating");
    let plan: LessonPlanV2 | null = null;
    let invalid: GroundedPlanMaterialization = initialWriterError
      ? {
          ok: false,
          code: "invalid_output",
          errors: ["writer_output_invalid_json"],
          error: initialWriterError instanceof Error ? initialWriterError : new Error(String(initialWriterError)),
        }
      : materializeGroundedPlan(raw, textbookContext);
    if (invalid.ok) {
      plan = invalid.value;
    } else {
      // One repair attempt covers both malformed schema output and unsupported
      // refs. The repair still receives only the frozen SGK evidence catalog.
      const repairInput = {
        ...contextPack,
        outline,
        repair: {
          errors: invalid.errors,
          invalid: initialWriterError instanceof Error
            ? { error: initialWriterError.message }
            : raw,
          groundingRules: [
            "formula_sourceRefs_must_include_formula_evidence_only_when_formula_refs_exist",
            "visual_sourceRefs_must_include_visual_evidence_only_when_visual_refs_exist",
            "all_sourceRefs_must_exist_in_textbookEvidence_and_citations",
            "when_no_matching_evidence_exists_keep_the_teaching_content_but_drop_the_sgk_attribution",
            "never_spell_numbers_or_formulas_as_words_to_avoid_the_check",
          ],
          // `keep_uncited` (not `remove_claims`): with an empty capability list
          // there is no SGK claim to falsify, so the repair must keep teaching
          // the mathematics and merely stop crediting it to the textbook.
          evidenceCapabilities: {
            formula: {
              refs: groundingRefPolicy.formulaRefs,
              onMissing: groundingRefPolicy.formulaRefs.length === 0 ? "keep_uncited" : "cite_exact_ref",
            },
            visual: {
              refs: groundingRefPolicy.visualRefs,
              onMissing: groundingRefPolicy.visualRefs.length === 0 ? "keep_uncited" : "cite_exact_ref",
            },
          },
          activityRequirements: initialWriterError
            ? []
            : createRepairActivityRequirements(raw, textbookContext),
        },
      };
      let repaired: unknown;
      try {
        repaired = await gateway.generateStructured<unknown>(
          "writer",
          repairInput,
          GROUNDED_LESSON_PLAN_V2_DRAFT_JSON_SCHEMA
        );
        await logAiUsage(db, {
          organizationId,
          userId,
          generationRunId: runId,
          provider,
          alias: "writer",
          success: true,
          usage: gatewayUsage(gateway),
        });
      } catch (repairError) {
        await logAiUsage(db, {
          organizationId,
          userId,
          generationRunId: runId,
          provider,
          alias: "writer",
          success: false,
          usage: gatewayUsage(gateway),
        });
        if (!canUseGroundedTextOnlyFallback(invalid) && !isRecoverableWriterFailure(initialWriterError ?? repairError)) {
          throw repairError;
        }
        console.warn(`[worker] using text-only grounded fallback after writer repair failure for run ${runId}`);
        usedTextOnlyFallback = true;
        plan = buildGroundedTextOnlyFallback({
          lesson: {
            title: lesson.title as string,
            grade: lesson.grade_id as number,
            subject: (subject?.name_vi as string) ?? "",
            durationMinutes,
            educationLevel: lesson.education_level_code as string,
          },
          outcomes,
          outline,
          pack: textbookContext,
        });
      }
      if (!plan) {
        invalid = materializeGroundedPlan(repaired, textbookContext);
        if (invalid.ok) {
          plan = invalid.value;
        } else if (invalid.code === "invalid_output") {
          // Second malformed response is terminal: preserve the draft shell.
          await markInvalidOutput(db, runId, lessonPlanId);
          await settleFailedQuota(refundFailedQuota, runId);
          return;
        } else if (canUseGroundedTextOnlyFallback(invalid)) {
          console.warn(`[worker] using text-only grounded fallback after unsupported writer repair for run ${runId}`);
          usedTextOnlyFallback = true;
          plan = buildGroundedTextOnlyFallback({
            lesson: {
              title: lesson.title as string,
              grade: lesson.grade_id as number,
              subject: (subject?.name_vi as string) ?? "",
              durationMinutes,
              educationLevel: lesson.education_level_code as string,
            },
            outcomes,
            outline,
            pack: textbookContext,
          });
        } else {
          throw new GenerationGroundingError("invalid_sgk_citation", { cause: invalid.error });
        }
      }
    }
    if (!plan) throw new Error("grounded_plan_materialization_unreachable");

    // The snapshot is derived only from server retrieval. Model citations can
    // never add an identity: they were hydrated from textbookContext above.
    const sourceSnapshot = {
      outcomeIds: curriculumOutcomeIds,
      textbookChunkIds: textbookContext.evidence
        .map((evidence) => evidence.chunkId)
        .filter((chunkId): chunkId is string => chunkId !== null),
      grounding: {
        schemaVersion: textbookContext.schemaVersion,
        scope: textbookContext.scope,
        textbookLabel: textbookContext.textbookLabel,
        pageStart: textbookContext.pageStart,
        pageEnd: textbookContext.pageEnd,
        evidence: textbookContext.evidence.map((evidence) => ({
          ref: evidence.ref,
          kind: evidence.kind,
          sourceId: evidence.sourceId,
          chunkId: evidence.chunkId,
          assetId: evidence.assetId,
          editionId: evidence.editionId,
          pageStart: evidence.pageStart,
          pageEnd: evidence.pageEnd,
          contentHash: evidence.contentHash,
        })),
      },
      sourceIds: Array.from(
        new Set([
          ...curriculumOutcomeIds,
          ...textbookContext.evidence.map((evidence) => evidence.sourceId),
        ])
      ),
    };

    const { versionId } = await persistCompletedVersion({
      lessonPlanId,
      runId,
      content: sanitizeLessonPlanV2ForTeacher(withPeriods(withFallbackNotice(plan, usedTextOnlyFallback), durationMinutes)),
      sourceSnapshot: { ...sourceSnapshot, textOnlyFallback: usedTextOnlyFallback },
    });
    // Past this point the generation has succeeded: the version is committed
    // and `persistCompletedVersion` set the lesson to `ready`. Any later error
    // must not undo that (see the catch below).
    persisted = true;

    // ---- completed ---- mark success right after the commit, before enqueue.
    const { error: doneErr } = await db
      .from("generation_runs")
      .update({ status: "completed", stage: "completed", error_code: null })
      .eq("id", runId);
    if (doneErr) throw doneErr;

    // A text-only fallback version is schema-valid but NOT teachable: every
    // activity says only "Khai thác nội dung trọng tâm trong SGK đã chọn".
    // Billing a unit for that is charging for a blank form, so refund it. The
    // version still stands (the teacher keeps something to edit) and the
    // CONTENT_SUBSTANCE quality rule scores it honestly.
    if (usedTextOnlyFallback) {
      console.warn(`[worker] refunding quota for run ${runId}: version is the text-only fallback shell`);
      await settleFailedQuota(refundFailedQuota, runId);
    }

    // Hand off to the quality worker (Task 12). The version is already
    // persisted, so a quality-enqueue failure is NON-FATAL: log it and move on
    // (quality can be re-enqueued later). The stable jobId (= versionId) dedups.
    try {
      await enqueueQuality(versionId);
    } catch (enqueueErr) {
      console.error(
        `[worker] failed to enqueue quality check for version ${versionId} (run ${runId}); ` +
          `version is persisted, quality can be re-enqueued:`,
        enqueueErr
      );
    }
  } catch (err) {
    if (persisted) {
      // The version is committed and the lesson is `ready`; a post-commit
      // failure (e.g. the run status update) must NOT fail the lesson. Leave
      // the run `completed`/lesson `ready` and surface the error in logs.
      console.error(`[worker] post-persist failure for run ${runId} (state left completed):`, err);
      return;
    }
    await markRunFailed(db, runId, lessonPlanId, normalizeErrorCode(err));
    // A provider/network failure is re-thrown for BullMQ to retry. Keep the
    // reservation alive until the final attempt so a later successful retry
    // is still charged exactly once; only a terminal failure is refunded.
    const attemptNumber = (job.attemptsMade ?? 0) + 1;
    const maxAttempts = Math.max(1, job.maxAttempts ?? 1);
    if (attemptNumber >= maxAttempts) {
      await settleFailedQuota(refundFailedQuota, runId);
    }
    throw err;
  }
}

function canUseGroundedTextOnlyFallback(
  result: Extract<GroundedPlanMaterialization, { ok: false }>,
): boolean {
  if (result.code !== "invalid_sgk_citation" || result.errors.length === 0) return false;
  return result.errors.every((error) => (
    error.includes("grounded_formula_evidence_required")
    || error.includes("grounded_visual_evidence_required")
  ));
}

/**
 * A writer failure is safe to recover with the conservative grounded fallback
 * after the repair attempt: the fallback is built only from the frozen server
 * evidence pack and never copies model claims. Configuration and contract
 * errors remain terminal so they are visible instead of being masked.
 */
function isRecoverableWriterFailure(error: unknown): boolean {
  if (error instanceof InvalidModelOutputError) return true;
  const code = normalizeErrorCode(error);
  return code === "timeout" || code === "provider_unavailable" || code === "rate_limited";
}

/**
 * Adds a plain-Vietnamese warning to a fallback shell so the teacher is told,
 * in the document itself, that the AI could not use the selected SGK package
 * and this draft needs rewriting. Previously the only hint was the phrase
 * "Bản dự phòng" buried in `assumptions` while the page still showed
 * "AI kiểm tra chất lượng: Rất tốt 100/100".
 */
function withFallbackNotice(plan: LessonPlanV2, usedFallback: boolean): LessonPlanV2 {
  if (!usedFallback) return plan;
  return {
    ...plan,
    assumptions: [
      "CẢNH BÁO: AI chưa soạn được nội dung chi tiết cho bài này từ nguồn SGK đã chọn, "
        + "đây mới là khung giáo án rỗng. Bạn hãy bấm \"AI sửa lại\" hoặc bật chế độ "
        + "\"Giáo án không có trong SGK?\" để soạn lại. Lượt tạo của bài này đã được hoàn lại.",
      ...plan.assumptions,
    ],
  };
}

/** Best-effort billing bookkeeping that never masks the original generation error. */
async function settleFailedQuota(
  refundFailedQuota: (generationRunId: string) => Promise<unknown>,
  generationRunId: string,
): Promise<void> {
  try {
    await refundFailedQuota(generationRunId);
  } catch (error) {
    console.error(`[worker] failed to refund lesson generation quota for run ${generationRunId}:`, error);
  }
}

type GroundedPlanMaterialization =
  | { ok: true; value: LessonPlanV2 }
  | { ok: false; code: "invalid_output" | "invalid_sgk_citation"; errors: string[]; error: Error };

/** Exported for unit tests; the grounded twin of `materializeFreeformPlan`. */
export function materializeGroundedPlan(raw: unknown, pack: GroundingPackV1): GroundedPlanMaterialization {
  const parsed = parseGroundedLessonPlanV2Draft(raw);
  if (!parsed.ok) {
    const error = new Error(`grounded lesson draft invalid: ${parsed.errors.join("; ")}`);
    return { ok: false, code: "invalid_output", errors: parsed.errors, error };
  }

  try {
    if (parsed.value.objectives.knowledge.length === 0 || parsed.value.citations.length === 0) {
      throw new Error("grounded_knowledge_citation_required");
    }

    const citations = hydrateGroundedCitations(parsed.value.citations, pack);
    const citedRefs = new Set(citations.map((citation) => citation.ref));
    for (const activity of parsed.value.activities) {
      const evidence = validateGroundedRefs(activity.sourceRefs, pack);
      if (activity.phase === "hinh_thanh" && evidence.length === 0) {
        throw new Error("grounded_formation_citation_required");
      }
      if (activity.sourceRefs.some((ref) => !citedRefs.has(ref))) {
        throw new Error("grounded_activity_citation_not_hydrated");
      }
      assertActivityClaimsHaveEvidence(activity, evidence, packCapabilities(pack));
    }

    const canonical = parseLessonPlanV2({ ...parsed.value, citations });
    if (!canonical.ok) {
      throw new Error(`hydrated lesson invalid: ${canonical.errors.join("; ")}`);
    }
    return { ok: true, value: canonical.value };
  } catch (cause) {
    const error = cause instanceof Error ? cause : new Error(String(cause));
    return { ok: false, code: "invalid_sgk_citation", errors: [error.message], error };
  }
}

/**
 * Enforces the per-activity capability contract, distinguishing the two cases
 * the old version collapsed into one:
 *
 *  - the pack HAS formula/visual assets but this activity claims one without
 *    citing it — a genuine mis-citation, still fatal; and
 *  - the pack has NO such assets at all (`capabilities.*` false) — a corpus
 *    coverage gap. There is nothing to mis-attribute, so the claim is allowed:
 *    the writer was told to present the mathematics without crediting it to
 *    the SGK. Failing here is what produced maths lessons with no digits and
 *    the empty "bản dự phòng" shells.
 */
function assertActivityClaimsHaveEvidence(
  activity: { content: string[]; product: string[]; organization: Record<string, string[]> },
  evidence: ReturnType<typeof validateGroundedRefs>,
  capabilities: { formula: boolean; visual: boolean },
): void {
  const analysis = analyzeGroundedClaimEvidence(
    activityClaimParts(activity),
    evidence.map((item) => item.kind),
  );

  if (capabilities.formula && analysis.hasFormulaClaim && !analysis.hasFormulaEvidence) {
    throw new Error("grounded_formula_evidence_required");
  }
  if (capabilities.visual && analysis.hasVisualClaim && !analysis.hasVisualEvidence) {
    throw new Error("grounded_visual_evidence_required");
  }
  // Same capability gate as the two rules above, and for the same reason. This
  // line used to be ungated, which put it in direct contradiction with the
  // `groundingInstruction` the writer receives for a formula-less pack: that
  // prompt ORDERS the model to spell out digits and calculations WITHOUT a SGK
  // ref, then this threw `grounded_numeric_evidence_required` the moment it
  // obeyed. `hasNumericClaim` is only `/\d/` over the activity's claim fields,
  // so "chia lớp thành 4 nhóm" and "trong 5 phút" tripped it just as readily as
  // a real textbook datum — and since every certified lesson in the corpus
  // reports `capabilities = {text}`, no grounded bài could reliably survive it.
  // A maths lesson (tia số, phép cộng) failed every single time.
  if (capabilities.formula && analysis.hasNumericClaim && evidence.length === 0) {
    throw new Error("grounded_numeric_evidence_required");
  }
}

/**
 * What the frozen evidence pack can actually back. `false` means the certified
 * package for this SGK lesson holds no asset of that kind, so a claim of that
 * kind cannot be a false attribution to the textbook (see
 * `assertActivityClaimsHaveEvidence`).
 */
function packCapabilities(pack: GroundingPackV1): { formula: boolean; visual: boolean } {
  const policy = createGroundingRefPolicy(pack);
  return { formula: policy.formulaRefs.length > 0, visual: policy.visualRefs.length > 0 };
}

function activityClaimParts(
  activity: { content: string[]; product: string[]; organization: Record<string, string[]> },
): string[] {
  return [
    ...activity.content,
    ...activity.product,
    ...Object.values(activity.organization).flat(),
  ];
}

function createGroundingRefPolicy(pack: GroundingPackV1): {
  formulaKinds: string[];
  formulaRefs: string[];
  visualKinds: string[];
  visualRefs: string[];
} {
  return {
    formulaKinds: [...GROUNDED_FORMULA_EVIDENCE_KINDS],
    formulaRefs: pack.evidence
      .filter((item) => (GROUNDED_FORMULA_EVIDENCE_KINDS as readonly string[]).includes(item.kind))
      .map((item) => item.ref),
    visualKinds: [...GROUNDED_VISUAL_EVIDENCE_KINDS],
    visualRefs: pack.evidence
      .filter((item) => (GROUNDED_VISUAL_EVIDENCE_KINDS as readonly string[]).includes(item.kind))
      .map((item) => item.ref),
  };
}

function createRepairActivityRequirements(raw: unknown, pack: GroundingPackV1): Array<{
  activityId: string;
  phase: string;
  currentSourceRefs: string[];
  requiresFormulaRefFrom: string[];
  requiresVisualRefFrom: string[];
}> {
  const parsed = parseGroundedLessonPlanV2Draft(raw);
  if (!parsed.ok) return [];
  const policy = createGroundingRefPolicy(pack);
  return parsed.value.activities.map((activity) => {
    const claims = analyzeGroundedClaimEvidence(activityClaimParts(activity), []);
    return {
      activityId: activity.id,
      phase: activity.phase,
      currentSourceRefs: activity.sourceRefs,
      requiresFormulaRefFrom: claims.hasFormulaClaim ? policy.formulaRefs : [],
      requiresVisualRefFrom: claims.hasVisualClaim ? policy.visualRefs : [],
    };
  });
}

function assertExactScope(
  expected: GroundingPackV1["scope"],
  pack: GroundingPackV1,
): void {
  if (
    pack.scope.gradeId !== expected.gradeId
    || pack.scope.subjectId !== expected.subjectId
    || pack.scope.editionId !== expected.editionId
    || pack.scope.textbookLessonId !== expected.textbookLessonId
  ) {
    throw new GroundingContractError("invalid_grounding_pack");
  }
}

function hasGroundingUnavailableCode(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return code === "scope_mismatch"
    || code === "edition_not_published"
    || code === "lesson_not_published"
    || code === "lesson_range_missing"
    || code === "no_published_chunks"
    || code === "evidence_not_covered";
}

/** Advances the run's stage without touching its terminal `status`. */
async function setStage(db: SupabaseClient, runId: string, stage: string): Promise<void> {
  const { error } = await db.from("generation_runs").update({ stage }).eq("id", runId);
  if (error) throw error;
}

/** Terminal state for output that never validated (even after one repair). */
async function markInvalidOutput(
  db: SupabaseClient,
  runId: string,
  lessonPlanId: string
): Promise<void> {
  await db
    .from("generation_runs")
    .update({ status: "failed", stage: "failed", error_code: "invalid_output" })
    .eq("id", runId);
  await db.from("lesson_plans").update({ status: "failed" }).eq("id", lessonPlanId);
}

/**
 * Terminal state for an unexpected crash. Best-effort (never throws) so it can
 * run inside a catch: the run is marked `failed` with a normalized code rather
 * than left stuck in an intermediate stage, and the lesson is flipped to
 * `failed` (its draft content is untouched).
 */
async function markRunFailed(
  db: SupabaseClient,
  runId: string,
  lessonPlanId: string,
  errorCode: string
): Promise<void> {
  try {
    await db
      .from("generation_runs")
      .update({ status: "failed", stage: "failed", error_code: errorCode })
      .eq("id", runId);
    await db.from("lesson_plans").update({ status: "failed" }).eq("id", lessonPlanId);
  } catch {
    // Swallow: we are already in a failure path and must not mask the original
    // error with a bookkeeping failure.
  }
}

/** Collapses provider/infra errors into a small, stable set of error codes. */
function normalizeErrorCode(err: unknown): string {
  if (err instanceof GenerationGroundingError) return err.code;
  if (err instanceof GroundingContractError || hasGroundingUnavailableCode(err)) return "needs_sgk_source";
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  if (msg.includes("source_documents_limit_exceeded")) return "source_documents_limit_exceeded";
  // OpenAI-SDK errors carry the HTTP status separately from the message; a
  // gateway timeout (e.g. Cloudflare 524 / upstream 504) has no "timeout" word
  // in its message, so classify by status too.
  const status =
    typeof (err as { status?: unknown })?.status === "number"
      ? (err as { status: number }).status
      : undefined;
  if (msg.includes("rate limit") || msg.includes("429") || status === 429) return "rate_limited";
  if (
    msg.includes("timeout") ||
    msg.includes("timed out") ||
    msg.includes("etimedout") ||
    msg.includes("aborted") ||
    status === 504 || // gateway timeout
    status === 524 // Cloudflare origin-response timeout (9router is Cloudflare-fronted)
  ) {
    return "timeout";
  }
  if (
    msg.includes("connection error") ||
    msg.includes("econnreset") ||
    msg.includes("socket hang up") ||
    status === 502 ||
    status === 503
  ) {
    return "provider_unavailable";
  }
  return "internal_error";
}
