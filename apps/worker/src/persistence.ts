import pg from "pg";
import type { LessonPlanCustomV1, LessonPlanV1, LessonPlanV2 } from "@soanday/ai-contracts";

export interface PersistCompletedVersionArgs {
  lessonPlanId: string;
  runId: string;
  content: unknown;
  sourceSnapshot: unknown;
}

/**
 * The persisted content is always a parsed `LessonPlanV1` or `LessonPlanV2`
 * (callers validate with `parseLessonPlanV1`/`parseLessonPlanV2` before
 * reaching this module), so `schemaVersion` is trusted as the discriminant
 * rather than re-validated here. Kept as a narrow cast (not a widened
 * `content` param type) so unit tests can exercise the persistence
 * mechanics with lightweight fixtures that aren't full lesson plans.
 */
function schemaVersionOf(content: unknown): "lesson-plan-v1" | "lesson-plan-v2" | "lesson-plan-custom-v1" {
  return (content as LessonPlanV1 | LessonPlanV2 | LessonPlanCustomV1).schemaVersion;
}

/**
 * Atomically records a completed generation as a new immutable
 * `lesson_plan_versions` row and points the draft's working copy at it.
 *
 * Runs in a single Postgres transaction (raw `pg` on `DATABASE_URL`) because
 * `lesson_plans.current_version_id` is a DEFERRABLE INITIALLY DEFERRED FK to a
 * version that does not exist until this same transaction inserts it — the two
 * writes must commit together.
 *
 * Idempotent on `runId`: if a version was already created by this run (a
 * retry, or `runGeneration` invoked twice), the existing version id is
 * returned and nothing is inserted. This is the guarantee that a run can never
 * produce two completed versions.
 */
export async function persistCompletedVersion(
  args: PersistCompletedVersionArgs
): Promise<{ versionId: string }> {
  const { lessonPlanId, runId, content, sourceSnapshot } = args;
  const connectionString = process.env.DATABASE_URL;
  const isLocal = /localhost|127\.0\.0\.1/.test(connectionString ?? "");
  const client = new pg.Client({
    connectionString,
    ssl: isLocal ? undefined : { rejectUnauthorized: false },
  });
  await client.connect();
  try {
    await client.query("begin");

    // Idempotency guard FIRST: a version already created by this run means the
    // work is done — return it without inserting a duplicate.
    const existing = await client.query<{ id: string; version_number: number }>(
      "select id, version_number from lesson_plan_versions where created_by_run_id = $1",
      [runId]
    );
    if (existing.rows.length > 0) {
      const existingId = existing.rows[0]!.id;
      const existingVersionNumber = existing.rows[0]!.version_number;
      // Self-heal: a prior attempt committed this version but may have failed
      // afterwards (e.g. the run status update), possibly leaving the lesson
      // flipped to `failed`. Idempotently restore the lesson to reflect the
      // committed version — status `ready`, pointing at it, with working
      // content backfilled only if it was never set. `working_revision` is NOT
      // bumped here (the version already exists; this is a repair, not a new
      // version).
      //
      // MONOTONIC: only advance/repair the pointer, never regress it. The
      // WHERE clause fires this UPDATE only when the lesson has no
      // `current_version_id` yet, or its current version is NOT newer than this
      // run's version. If a LATER run already committed a newer version, this
      // (older) run's retry leaves `current_version_id`/`working_content`
      // untouched — the newer version has already won.
      await client.query(
        `update lesson_plans lp
            set status = 'ready',
                current_version_id = $1,
                working_schema_version = $5,
                working_content = coalesce(lp.working_content, $2::jsonb)
          where lp.id = $3
            and (
              lp.current_version_id is null
              or (
                select v.version_number
                  from lesson_plan_versions v
                 where v.id = lp.current_version_id
              ) <= $4
            )`,
        [
          existingId,
          JSON.stringify(content),
          lessonPlanId,
          existingVersionNumber,
          schemaVersionOf(content),
        ]
      );
      await client.query("commit");
      return { versionId: existingId };
    }

    // Next version number for this lesson (1-based, gap-free per lesson).
    const nextRes = await client.query<{ n: number }>(
      "select coalesce(max(version_number), 0) + 1 as n from lesson_plan_versions where lesson_plan_id = $1",
      [lessonPlanId]
    );
    const versionNumber = nextRes.rows[0]!.n;

    const insertRes = await client.query<{ id: string }>(
      `insert into lesson_plan_versions
         (lesson_plan_id, version_number, content, source_snapshot, created_by_run_id)
       values ($1, $2, $3::jsonb, $4::jsonb, $5)
       returning id`,
      [
        lessonPlanId,
        versionNumber,
        JSON.stringify(content),
        JSON.stringify(sourceSnapshot),
        runId,
      ]
    );
    const versionId = insertRes.rows[0]!.id;

    await client.query(
      `update lesson_plans
          set working_content = $1::jsonb,
              working_schema_version = $4,
              current_version_id = $2,
              working_revision = working_revision + 1,
              status = 'ready'
        where id = $3`,
      [JSON.stringify(content), versionId, lessonPlanId, schemaVersionOf(content)]
    );

    await client.query("commit");
    return { versionId };
  } catch (err) {
    await client.query("rollback").catch(() => {});
    throw err;
  } finally {
    await client.end();
  }
}
