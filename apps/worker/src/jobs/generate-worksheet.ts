import type { SupabaseClient } from "@supabase/supabase-js";
import {
  adaptLessonPlanV2ToV1,
  parseWorksheetCreationSettings,
  validateWorksheetBlueprintForSettings,
  validateWorksheetDocumentForOutcomes,
  type WorksheetCreationSettings,
} from "@soanday/domain";
import {
  WORKSHEET_DOCUMENT_JSON_SCHEMA,
  buildWorksheetGenerateInput,
  createGateway,
  parseLessonPlanV1,
  parseLessonPlanV2,
  parseWorksheetSourceSnapshot,
  type AIGateway,
  type WorksheetAiSource,
} from "@soanday/ai-contracts";
import { createServiceSupabase } from "../supabase.js";
import { gatewayUsage, logAiUsage } from "../ai-usage.js";

export interface GenerateWorksheetJob {
  worksheetId: string;
}

export interface GenerateWorksheetDependencies {
  db?: SupabaseClient;
  gateway?: AIGateway;
}

export class WorksheetGenerationError extends Error {
  constructor(public readonly code: "worksheet_generation_failed" | "worksheet_claim_lost" | "invalid_worksheet_blueprint" | "invalid_worksheet_document", message: string) {
    super(message);
    this.name = "WorksheetGenerationError";
  }
}

export async function generateWorksheet(
  { worksheetId }: GenerateWorksheetJob,
  dependencies: GenerateWorksheetDependencies = {},
): Promise<void> {
  const db = dependencies.db ?? createServiceSupabase();
  const gateway = dependencies.gateway ?? createGateway();
  let claimed = false;
  try {
    const worksheetResult = await db.from("worksheets")
      .select("id, organization_id, created_by_user_id, lesson_plan_version_id, source_snapshot, title, worksheet_type, status, settings, current_revision_id, updated_at")
      .eq("id", worksheetId)
      .maybeSingle();
    if (worksheetResult.error) throw worksheetResult.error;
    if (!worksheetResult.data) throw new WorksheetGenerationError("worksheet_generation_failed", "Worksheet not found");
    if (worksheetResult.data.status === "EDITING") return;
    if (!worksheetResult.data.current_revision_id) throw new WorksheetGenerationError("invalid_worksheet_blueprint", "Worksheet has no approved blueprint revision");

    const revisionResult = await db.from("worksheet_revisions")
      .select("id, revision_no, blueprint, document")
      .eq("id", worksheetResult.data.current_revision_id as string)
      .maybeSingle();
    if (revisionResult.error) throw revisionResult.error;
    if (!revisionResult.data?.blueprint || revisionResult.data.document) {
      if (revisionResult.data?.document) return;
      throw new WorksheetGenerationError("invalid_worksheet_blueprint", "Current revision is not an approved blueprint");
    }

    const claim = await db.from("worksheets")
      .update({ status: "GENERATING", last_error_code: null })
      .eq("id", worksheetId)
      .eq("status", worksheetResult.data.status as string)
      .eq("updated_at", worksheetResult.data.updated_at as string)
      .select("updated_at")
      .maybeSingle();
    if (claim.error) throw claim.error;
    if (!claim.data) return;
    claimed = true;

    const settingsResult = parseWorksheetCreationSettings(worksheetResult.data.settings);
    if (!settingsResult.ok) throw new WorksheetGenerationError("invalid_worksheet_blueprint", settingsResult.errors.join("; "));
    const settings = settingsResult.value;
    const source = await loadWorksheetSource(db, worksheetResult.data.lesson_plan_version_id as string | null, worksheetResult.data.organization_id as string, worksheetResult.data.source_snapshot);
    const blueprintResult = validateWorksheetBlueprintForSettings(revisionResult.data.blueprint, settings, source.outcomeIds, source.source.lessonPlanVersionId);
    if (!blueprintResult.ok) throw new WorksheetGenerationError("invalid_worksheet_blueprint", blueprintResult.errors.join("; "));

    const rawDocument = await gateway.generateStructured<unknown>(
      "writer",
      buildWorksheetGenerateInput({ source: source.source, settings, blueprint: blueprintResult.value }),
      WORKSHEET_DOCUMENT_JSON_SCHEMA,
    );
    await logAiUsage(db, {
      organizationId: worksheetResult.data.organization_id as string,
      userId: worksheetResult.data.created_by_user_id as string,
      provider: process.env.AI_PROVIDER ?? "fake",
      alias: "writer",
      success: true,
      usage: gatewayUsage(gateway),
    });
    const documentResult = validateWorksheetDocumentForOutcomes(rawDocument, source.outcomeIds);
    if (!documentResult.ok) throw new WorksheetGenerationError("invalid_worksheet_document", documentResult.errors.join("; "));

    const revisionInsert = await db.from("worksheet_revisions").insert({
      worksheet_id: worksheetId,
      revision_no: Number(revisionResult.data.revision_no) + 1,
      blueprint: null,
      document: documentResult.value,
      origin: "AI",
      parent_revision_id: revisionResult.data.id,
      created_by_user_id: worksheetResult.data.created_by_user_id,
    }).select("id, revision_no").single();
    if (revisionInsert.error) throw revisionInsert.error;

    const finish = await db.from("worksheets")
      .update({ status: "EDITING", current_revision_id: revisionInsert.data.id, last_error_code: null })
      .eq("id", worksheetId)
      .eq("status", "GENERATING")
      .select("id")
      .maybeSingle();
    if (finish.error) throw finish.error;
    if (!finish.data) throw new WorksheetGenerationError("worksheet_claim_lost", "Worksheet claim changed before document persistence");
  } catch (error) {
    if (claimed) {
      await db.from("worksheets")
        .update({ status: "FAILED", last_error_code: normalizeWorksheetError(error) })
        .eq("id", worksheetId)
        .eq("status", "GENERATING");
    }
    throw error;
  }
}

async function loadWorksheetSource(db: SupabaseClient, versionId: string | null, organizationId: string, sourceSnapshot: unknown): Promise<{ source: WorksheetAiSource; outcomeIds: string[] }> {
  const snapshot = parseWorksheetSourceSnapshot(sourceSnapshot);
  if (snapshot) return { source: snapshot.source, outcomeIds: snapshot.outcomeIds };
  if (!versionId) throw new WorksheetGenerationError("worksheet_generation_failed", "Worksheet source snapshot is missing");
  const versionResult = await db.from("lesson_plan_versions").select("content, lesson_plan_id").eq("id", versionId).maybeSingle();
  if (versionResult.error) throw versionResult.error;
  if (!versionResult.data) throw new WorksheetGenerationError("worksheet_generation_failed", "Frozen lesson version not found");
  const lessonResult = await db.from("lesson_plans").select("organization_id").eq("id", versionResult.data.lesson_plan_id as string).maybeSingle();
  if (lessonResult.error) throw lessonResult.error;
  if (!lessonResult.data || lessonResult.data.organization_id !== organizationId) throw new WorksheetGenerationError("worksheet_generation_failed", "Worksheet source scope mismatch");

  const parsedV1 = parseLessonPlanV1(versionResult.data.content);
  const lessonPlan = parsedV1.ok ? parsedV1.value : (() => {
    const parsedV2 = parseLessonPlanV2(versionResult.data.content);
    return parsedV2.ok ? adaptLessonPlanV2ToV1(parsedV2.value) : null;
  })();
  if (!lessonPlan || lessonPlan.objectives.length === 0) throw new WorksheetGenerationError("worksheet_generation_failed", "Frozen lesson is invalid");
  const outcomeIds = lessonPlan.objectives.map((objective) => objective.id);
  return {
    outcomeIds,
    source: {
      sourceType: "LESSON_PLAN",
      lessonPlanVersionId: versionId,
      title: lessonPlan.metadata.title,
      grade: lessonPlan.metadata.grade,
      subject: lessonPlan.metadata.subject,
      durationMinutes: lessonPlan.metadata.durationMinutes,
      objectives: outcomeIds,
      activities: lessonPlan.activities.map((activity) => ({ id: activity.id, title: activity.title, content: activity.resources, product: activity.expectedProducts })),
    },
  };
}

function normalizeWorksheetError(error: unknown): string {
  if (error instanceof WorksheetGenerationError) return error.code;
  return "worksheet_generation_failed";
}
