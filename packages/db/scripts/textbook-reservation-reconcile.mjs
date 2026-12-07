import { pathToFileURL } from "node:url";
import pg from "pg";

export async function reconcileExpiredTextbookReservations(database, { apply = false, limit = 100 } = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 1_000) throw new Error("invalid textbook reservation reconcile limit");
  if (!apply) {
    const preview = await database.query(
      `select id from public.textbook_files
        where upload_state = 'reserved' and reservation_expires_at <= clock_timestamp()
          and current_ingestion_run_id is null
        order by reservation_expires_at, id limit $1`,
      [limit],
    );
    return { candidates: preview.rows.map((row) => row.id), abandoned: [] };
  }
  await database.query("begin");
  try {
    const result = await database.query(
      `with due as (
         select file.id from public.textbook_files file
          where file.upload_state = 'reserved' and file.reservation_expires_at <= clock_timestamp()
            and file.current_ingestion_run_id is null
            and not exists (select 1 from public.textbook_ingestion_runs run where run.file_id = file.id)
          order by file.reservation_expires_at, file.id
          for update skip locked limit $1
       )
       update public.textbook_files file
          set upload_state = 'abandoned', abandoned_at = clock_timestamp(),
              abandonment_reason = 'reservation_expired', error_code = 'reservation_expired',
              upload_token_issued_at = null, upload_token_expires_at = null,
              upload_token_issue_count = 0
         from due where file.id = due.id
       returning file.id`,
      [limit],
    );
    await database.query("commit");
    const ids = result.rows.map((row) => row.id);
    return { candidates: ids, abandoned: ids };
  } catch (error) {
    await database.query("rollback").catch(() => undefined);
    throw error;
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("textbook reservation reconcile requires DATABASE_URL");
  const apply = process.argv.includes("--apply");
  const limitArgument = process.argv.find((argument) => argument.startsWith("--limit="));
  const limit = limitArgument ? Number(limitArgument.slice(8)) : 100;
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    process.stdout.write(`${JSON.stringify(await reconcileExpiredTextbookReservations(client, { apply, limit }), null, 2)}\n`);
  } finally {
    await client.end();
  }
}
