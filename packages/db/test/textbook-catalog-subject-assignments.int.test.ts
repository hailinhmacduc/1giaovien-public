import { createHash } from "node:crypto";
import { config } from "dotenv";
import pg from "pg";
import { describe, expect, it } from "vitest";

config({ path: new URL("../../../.env", import.meta.url).pathname });

const connectionString = process.env.DATABASE_URL;
const run = connectionString ? it : it.skip;

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

run("keeps canonical textbook subjects service-only, source-bound and immutable", async () => {
  const client = new pg.Client({ connectionString });
  await client.connect();
  await client.query("begin");
  try {
    await client.query(
      "insert into public.education_levels(code,name_vi) values ('primary','Tiểu học') on conflict do nothing",
    );
    await client.query(
      "insert into public.grades(id,education_level_code,name_vi) values (1,'primary','Lớp 1') on conflict do nothing",
    );
    const subjectIds = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
    await client.query(
      `insert into public.subjects(id,name_vi,slug) values
       ($1,'Môn nguồn',$4),($2,'Môn chuẩn',$5),($3,'Môn khác',$6)`,
      [...subjectIds, ...subjectIds.map((id) => `subject-${id}`)],
    );
    const [source, canonical, unrelated] = subjectIds;
    const series = await client.query<{ id: string }>(
      "insert into public.textbook_series(slug,name_vi) values ($1,'Bộ kiểm thử môn chuẩn') returning id::text",
      [`catalog-subject-${crypto.randomUUID()}`],
    );
    const textbook = await client.query<{ id: string }>(
      `insert into public.textbooks(
         series_id,education_level_code,grade_id,subject_id,title,normalized_title
       ) values ($1,'primary',1,$2,'SGK kiểm thử môn chuẩn',$3) returning id::text`,
      [series.rows[0]!.id, source, `sgk-kiem-thu-${crypto.randomUUID()}`],
    );
    const assignment = await client.query<{ textbook_id: string; canonical_subject_id: string }>(
      `insert into public.textbook_catalog_subject_assignments(
         textbook_id,source_subject_id,canonical_subject_id,evidence_kind,evidence_hash
       ) values ($1,$2,$3,'lesson_catalog',$4)
       returning textbook_id::text, canonical_subject_id::text`,
      [textbook.rows[0]!.id, source, canonical, sha256("verified lesson catalog")],
    );
    expect(assignment.rows).toEqual([{
      textbook_id: textbook.rows[0]!.id,
      canonical_subject_id: canonical,
    }]);

    const grants = await client.query<{
      service_select: boolean;
      anon_select: boolean;
      authenticated_select: boolean;
      service_insert: boolean;
    }>(`select
      has_table_privilege('service_role','public.textbook_catalog_subject_assignments','select') service_select,
      has_table_privilege('anon','public.textbook_catalog_subject_assignments','select') anon_select,
      has_table_privilege('authenticated','public.textbook_catalog_subject_assignments','select') authenticated_select,
      has_table_privilege('service_role','public.textbook_catalog_subject_assignments','insert') service_insert`);
    expect(grants.rows[0]).toEqual({
      service_select: true,
      anon_select: false,
      authenticated_select: false,
      service_insert: true,
    });

    await client.query("savepoint source_mismatch");
    await expect(client.query(
      `insert into public.textbook_catalog_subject_assignments(
         textbook_id,source_subject_id,canonical_subject_id,evidence_kind,evidence_hash
       ) values ($1,$2,$3,'source_filename',$4)`,
      [textbook.rows[0]!.id, unrelated, canonical, sha256("wrong source")],
    )).rejects.toThrow(/textbook_catalog_subject_source_mismatch/iu);
    await client.query("rollback to savepoint source_mismatch");

    await client.query("savepoint immutable_update");
    await expect(client.query(
      "update public.textbook_catalog_subject_assignments set evidence_kind='source_filename' where textbook_id=$1",
      [textbook.rows[0]!.id],
    )).rejects.toThrow(/textbook_catalog_subject_assignment_immutable/iu);
    await client.query("rollback to savepoint immutable_update");

    await client.query("savepoint immutable_delete");
    await expect(client.query(
      "delete from public.textbook_catalog_subject_assignments where textbook_id=$1",
      [textbook.rows[0]!.id],
    )).rejects.toThrow(/textbook_catalog_subject_assignment_immutable/iu);
    await client.query("rollback to savepoint immutable_delete");
  } finally {
    await client.query("rollback");
    await client.end();
  }
});
