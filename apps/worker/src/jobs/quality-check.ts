import { parseLessonPlanV1, parseLessonPlanV2, type LessonPlanV2 } from "@soanday/ai-contracts";
import { runDeterministicQuality, runDeterministicQualityV2 } from "@soanday/domain";
import type { QualityResult } from "@soanday/domain";
import { createServiceSupabase } from "../supabase.js";

/**
 * The payload enqueued onto `lesson.quality` (by `runGeneration`, Task 11,
 * and by `POST /api/lesson-plans/[id]/quality-check`, Task 12).
 */
export interface RunQualityCheckJob {
  versionId: string;
}

interface SourceSnapshot {
  outcomeIds?: string[];
  sourceIds?: string[];
  /** Present only on versions generated from the strict, published-SGK path. */
  grounding?: unknown;
}

/**
 * Runs the deterministic quality rules against an immutable
 * `lesson_plan_versions` row and persists the result.
 *
 * A persisted version is always schema-valid (it was validated by
 * `runGeneration` before being written), so a parse failure here indicates
 * data corruption — this throws rather than writing a bogus quality check
 * for content that isn't actually a valid lesson plan. Which schema/rule set
 * applies is decided by `content.schemaVersion`: `"lesson-plan-v2"` content
 * is parsed as `LessonPlanV2` and scored by `runDeterministicQualityV2`;
 * everything else (including versions with no `schemaVersion` at all, i.e.
 * the original `LessonPlanV1` shape) is parsed as `LessonPlanV1`.
 *
 * IDEMPOTENT per version: any existing `quality_checks` row for this
 * `lesson_plan_version_id` is deleted first (cascading to its
 * `quality_issues`), then one fresh check + its issues are inserted. Running
 * this twice for the same version always leaves exactly one check row.
 */
export async function runQualityCheck({ versionId }: RunQualityCheckJob): Promise<void> {
  const db = createServiceSupabase();

  const { data: version, error: versionErr } = await db
    .from("lesson_plan_versions")
    .select("content, source_snapshot")
    .eq("id", versionId)
    .single();
  if (versionErr) throw versionErr;
  if (!version) throw new Error(`lesson_plan_versions row ${versionId} not found`);

  const sourceSnapshot = (version.source_snapshot ?? {}) as SourceSnapshot;
  const knownSourceIds = sourceSnapshot.sourceIds ?? [];

  const isV2 = (version.content as { schemaVersion?: string } | null)?.schemaVersion === "lesson-plan-v2";

  let result: QualityResult;
  if (isV2) {
    const parsed = parseLessonPlanV2(version.content);
    if (!parsed.ok) {
      throw new Error(
        `lesson_plan_versions ${versionId} content failed LessonPlanV2 validation: ${parsed.errors.join("; ")}`
      );
    }
    assertFrozenGroundingIntegrity(parsed.value, sourceSnapshot);
    result = runDeterministicQualityV2(parsed.value, knownSourceIds);
  } else {
    const parsed = parseLessonPlanV1(version.content);
    if (!parsed.ok) {
      throw new Error(
        `lesson_plan_versions ${versionId} content failed LessonPlanV1 validation: ${parsed.errors.join("; ")}`
      );
    }
    result = runDeterministicQuality(parsed.value, knownSourceIds);
  }

  // Idempotency guard: clear any prior check for this version (cascades to
  // its issues via the FK) before inserting the fresh one.
  const { error: deleteErr } = await db
    .from("quality_checks")
    .delete()
    .eq("lesson_plan_version_id", versionId);
  if (deleteErr) throw deleteErr;

  const { data: check, error: insertErr } = await db
    .from("quality_checks")
    .insert({
      lesson_plan_version_id: versionId,
      score: result.score,
      breakdown: result.breakdown,
    })
    .select("id")
    .single();
  if (insertErr) throw insertErr;
  const checkId = check!.id as string;

  if (result.issues.length > 0) {
    const { error: issuesErr } = await db.from("quality_issues").insert(
      result.issues.map((issue) => ({
        quality_check_id: checkId,
        rule_key: issue.ruleKey,
        severity: issue.severity,
        target_path: issue.targetPath,
        message_vi: issue.messageVi,
        rationale_vi: issue.rationaleVi,
        suggested_action: issue.suggestedAction ?? null,
      }))
    );
    if (issuesErr) throw issuesErr;
  }
}

/**
 * A legacy version has no `source_snapshot.grounding` and stays compatible
 * with the pre-SGK quality rules. A newly generated grounded version is
 * different: citations must still be the exact server-hydrated identities in
 * its immutable snapshot. Never let a later tamper or migration silently turn
 * a citation into a merely text-matching reference.
 */
function assertFrozenGroundingIntegrity(plan: LessonPlanV2, snapshot: SourceSnapshot): void {
  // A freeform version carries an EXPLICIT `grounding: null` (see
  // `buildFreeformSourceSnapshot`): no SGK contract to verify, so it must exit
  // here exactly like a legacy version. Comparing with `=== undefined` let
  // `null` fall through into the grounded branch below, where `isRecord(null)`
  // is false — every freeform quality check died with `grounded_snapshot_invalid`
  // and the lesson page hung on "Đang chờ kiểm tra chất lượng…" forever.
  if (snapshot.grounding == null) return;

  if (!isRecord(snapshot.grounding) || snapshot.grounding.schemaVersion !== "grounding-pack-v1") {
    throw new Error("grounded_snapshot_invalid");
  }
  const rawEvidence = snapshot.grounding.evidence;
  if (!Array.isArray(rawEvidence) || rawEvidence.length === 0) {
    throw new Error("grounded_snapshot_evidence_missing");
  }

  const knownSourceIds = new Set(snapshot.sourceIds ?? []);
  const evidenceByRef = new Map<string, FrozenEvidence>();
  for (const item of rawEvidence) {
    const evidence = parseFrozenEvidence(item);
    if (evidenceByRef.has(evidence.ref) || !knownSourceIds.has(evidence.sourceId)) {
      throw new Error("grounded_snapshot_evidence_invalid");
    }
    evidenceByRef.set(evidence.ref, evidence);
  }

  if (plan.citations.length === 0) {
    throw new Error("grounded_snapshot_citation_missing");
  }
  const citationRefs = new Set<string>();
  for (const citation of plan.citations) {
    const evidence = evidenceByRef.get(citation.ref);
    if (
      !evidence ||
      citationRefs.has(citation.ref) ||
      citation.sourceId !== evidence.sourceId ||
      (citation.chunkId ?? null) !== evidence.chunkId ||
      citation.pageStart !== evidence.pageStart ||
      citation.pageEnd !== evidence.pageEnd
    ) {
      throw new Error("grounded_snapshot_citation_mismatch");
    }
    citationRefs.add(citation.ref);
  }

  for (const activity of plan.activities) {
    if (activity.phase === "hinh_thanh" && activity.sourceRefs.length === 0) {
      throw new Error("grounded_snapshot_formation_citation_missing");
    }
    for (const ref of activity.sourceRefs) {
      if (!evidenceByRef.has(ref) || !citationRefs.has(ref)) {
        throw new Error("grounded_snapshot_activity_citation_mismatch");
      }
    }
  }
}

interface FrozenEvidence {
  ref: string;
  sourceId: string;
  chunkId: string | null;
  pageStart: number;
  pageEnd: number;
}

function parseFrozenEvidence(value: unknown): FrozenEvidence {
  if (!isRecord(value)) throw new Error("grounded_snapshot_evidence_invalid");
  const { ref, sourceId, chunkId, pageStart, pageEnd, contentHash } = value;
  if (
    typeof ref !== "string" ||
    !/^[TV][1-9]\d*$/u.test(ref) ||
    typeof sourceId !== "string" ||
    typeof chunkId !== "string" && chunkId !== null ||
    typeof pageStart !== "number" ||
    !Number.isInteger(pageStart) ||
    typeof pageEnd !== "number" ||
    !Number.isInteger(pageEnd) ||
    pageStart < 1 ||
    pageEnd < pageStart ||
    typeof contentHash !== "string" ||
    !/^[a-f0-9]{64}$/u.test(contentHash)
  ) {
    throw new Error("grounded_snapshot_evidence_invalid");
  }
  return { ref, sourceId, chunkId, pageStart, pageEnd };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
