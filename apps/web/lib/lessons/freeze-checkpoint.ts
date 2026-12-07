import pg from "pg";

export interface FreezeCheckpointResult {
  versionId: string;
  versionNumber: number;
}

/**
 * Atomically freezes a lesson's current `working_content` as a new
 * immutable `lesson_plan_versions` row and points `current_version_id` at
 * it. Used by `POST /api/lesson-plans/[id]/exports` when the working draft
 * has diverged from its last saved checkpoint and there's nothing to export
 * yet.
 *
 * Runs in a single Postgres transaction via raw `pg` on `DATABASE_URL` — the
 * same pattern as `apps/worker/src/persistence.ts` — because
 * `lesson_plans.current_version_id` is a DEFERRABLE INITIALLY DEFERRED FK to
 * a version row that does not exist until this same transaction inserts it,
 * so the insert and the pointer update must commit together.
 *
 * `select ... for update` locks the lesson row for the transaction's
 * duration so two concurrent freezes (e.g. a double-click) can't both read
 * the same "next version number" and collide on the
 * `(lesson_plan_id, version_number)` unique constraint — the second waits
 * for the first to commit, then computes a fresh number.
 *
 * The caller is responsible for auth/membership (checked via the session's
 * RLS client before this is ever invoked) and for `content` already being a
 * valid, normalized `LessonPlanV1` — this function trusts its input.
 */
export async function freezeCheckpointVersion(
  lessonPlanId: string,
  content: unknown
): Promise<FreezeCheckpointResult> {
  const connectionString = process.env.DATABASE_URL;
  const isLocal = /localhost|127\.0\.0\.1/.test(connectionString ?? "");
  const client = new pg.Client({
    connectionString,
    ssl: isLocal ? undefined : { rejectUnauthorized: false },
  });
  await client.connect();
  try {
    await client.query("begin");

    await client.query("select id from lesson_plans where id = $1 for update", [lessonPlanId]);

    const nextRes = await client.query<{ n: number }>(
      "select coalesce(max(version_number), 0) + 1 as n from lesson_plan_versions where lesson_plan_id = $1",
      [lessonPlanId]
    );
    const versionNumber = nextRes.rows[0]!.n;

    const insertRes = await client.query<{ id: string }>(
      `insert into lesson_plan_versions (lesson_plan_id, version_number, content, source_snapshot)
       values ($1, $2, $3::jsonb, '{}'::jsonb)
       returning id`,
      [lessonPlanId, versionNumber, JSON.stringify(content)]
    );
    const versionId = insertRes.rows[0]!.id;

    await client.query("update lesson_plans set current_version_id = $1 where id = $2", [
      versionId,
      lessonPlanId,
    ]);

    await client.query("commit");
    return { versionId, versionNumber };
  } catch (err) {
    await client.query("rollback").catch(() => {});
    throw err;
  } finally {
    await client.end();
  }
}
