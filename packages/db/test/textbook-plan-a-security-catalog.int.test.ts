import { config } from "dotenv";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

config({ path: new URL("../../../.env", import.meta.url).pathname });

// @ts-ignore The executable audit is plain ESM so Node can run it without a build step.
import { auditPlanASecuritySnapshot, findMissingForeignKeyIndexes, readSecuritySnapshot } from "../scripts/textbook-plan-a-security-audit.mjs";

const suffix = crypto.randomUUID().replaceAll("-", "");
const parentTable = `textbook_audit_parent_${suffix}`;
const childTable = `textbook_audit_child_${suffix}`;
const inheritedRole = `textbook_audit_reader_${suffix}`;
const policyName = `textbook_audit_policy_${suffix}`;
const invalidObjectName = `${suffix}/../outside.pdf`;
const editionId = "11111111-1111-4111-8111-111111111111";
const fileId = "22222222-2222-4222-8222-222222222222";
const runId = "33333333-3333-4333-8333-333333333333";
let client: pg.Client;

beforeEach(async () => {
  client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  await client.query("begin");
});

afterEach(async () => {
  await client.query("rollback");
  await client.end();
});

describe("Plan A live foreign-key index audit", () => {
  it("requires the complete FK key list to lead a plain non-partial index", async () => {
    await client.query(`
      create table public.${parentTable} (a int not null, b int not null, primary key (a, b));
      create table public.${childTable} (
        a int not null,
        b int not null,
        other_id int not null,
        note text not null,
        constraint ${childTable}_fk foreign key (a, b) references public.${parentTable}(a, b)
      );
      create index ${childTable}_nonleading_idx on public.${childTable} (other_id, a, b);
      create index ${childTable}_partial_idx on public.${childTable} (a, b) where other_id > 0;
      create index ${childTable}_expression_idx on public.${childTable} (a, b, lower(note));
    `);

    const missingBefore = await findMissingForeignKeyIndexes(client, `${childTable}%`);
    expect(missingBefore).toEqual([
      {
        constraintName: `${childTable}_fk`,
        fkColumns: ["a", "b"],
        tableName: childTable,
      },
    ]);

    await client.query(`create index ${childTable}_leading_idx on public.${childTable} (a, b, other_id)`);
    await expect(findMissingForeignKeyIndexes(client, `${childTable}%`)).resolves.toEqual([]);
  });

  it("observes PUBLIC table access and column-only grants through effective privileges", async () => {
    await client.query(`grant select on public.textbook_files to public`);
    let { snapshot } = await readSecuritySnapshot(client);
    expect(snapshot.effectiveTablePrivileges).toEqual(expect.arrayContaining([
      { grantee: "anon", tableName: "textbook_files", privilege: "SELECT" },
      { grantee: "authenticated", tableName: "textbook_files", privilege: "SELECT" },
    ]));

    await client.query(`revoke select on public.textbook_files from public`);
    await client.query(`grant select (storage_path) on public.textbook_files to anon`);
    ({ snapshot } = await readSecuritySnapshot(client));
    expect(snapshot.columnOnlyPrivileges).toContainEqual({
      grantee: "anon",
      tableName: "textbook_files",
      columnName: "storage_path",
      privilege: "SELECT",
    });
  });

  it("observes a table grant inherited through role membership", async () => {
    await client.query(`create role ${inheritedRole} nologin`);
    await client.query(`grant select on public.textbook_files to ${inheritedRole}`);
    await client.query(`grant ${inheritedRole} to anon`);

    const { snapshot } = await readSecuritySnapshot(client);
    expect(snapshot.effectiveTablePrivileges).toContainEqual({
      grantee: "anon",
      tableName: "textbook_files",
      privilege: "SELECT",
    });
  });

  it("observes exact function ACL execution and private schema exposure", async () => {
    await client.query(`grant execute on function private.has_platform_role(public.platform_role) to anon`);
    await client.query(`grant usage on schema private to public`);

    const { snapshot } = await readSecuritySnapshot(client);
    expect(snapshot.allSecurityDefiners).toContainEqual(expect.objectContaining({
      signature: "private.has_platform_role(platform_role)",
      anonExecute: true,
      proAcl: expect.stringContaining("anon=X"),
    }));
    expect(snapshot.privateSchemaPrivileges).toEqual(expect.arrayContaining([
      expect.objectContaining({ grantee: "anon", usage: true }),
      expect.objectContaining({ grantee: "authenticated", usage: true }),
    ]));
  });

  it("observes Storage policies and non-canonical textbook objects", async () => {
    await client.query(`create policy ${policyName} on storage.objects for select to anon using (bucket_id = 'textbooks')`);
    await client.query(
      `insert into storage.objects (bucket_id, name, metadata) values ('textbooks', $1, '{"mimetype":"application/pdf"}'::jsonb)`,
      [invalidObjectName],
    );

    const { snapshot } = await readSecuritySnapshot(client);
    expect(snapshot.storagePolicies).toContainEqual(expect.objectContaining({ policyName }));
    expect(snapshot.invalidStorageObjects).toContainEqual(expect.objectContaining({
      name: invalidObjectName,
      mimeType: "application/pdf",
    }));
  });

  const invalidStorageFixtures = [
    ["canonical PDF with NULL metadata", `${editionId}/${fileId}/null-metadata.pdf`, null],
    ["canonical PDF with missing MIME", `${editionId}/${fileId}/missing-mime.pdf`, { size: 10 }],
    ["canonical PNG with NULL metadata", `${editionId}/${runId}/pages/1.png`, null],
    ["canonical PNG with missing MIME", `${editionId}/${runId}/pages/2.png`, { size: 10 }],
    ["canonical PDF with wrong MIME", `${editionId}/${fileId}/wrong-mime.pdf`, { mimetype: "image/png", size: 10 }],
    ["canonical PNG with wrong MIME", `${editionId}/${runId}/pages/3.png`, { mimetype: "application/pdf", size: 10 }],
    ["canonical PDF with missing size", `${editionId}/${fileId}/missing-size.pdf`, { mimetype: "application/pdf" }],
    ["canonical PNG with NULL size", `${editionId}/${runId}/pages/4.png`, { mimetype: "image/png", size: null }],
    ["canonical PDF with zero size", `${editionId}/${fileId}/zero-size.pdf`, { mimetype: "application/pdf", size: 0 }],
    ["NULL object name and generated path", null, { mimetype: "application/pdf", size: 10 }],
  ] as const;

  it.each(invalidStorageFixtures)("fails closed for %s", async (_label, name, metadata) => {
    await client.query(
      "insert into storage.objects (bucket_id, name, metadata) values ('textbooks', $1, $2::jsonb)",
      [name, metadata === null ? null : JSON.stringify(metadata)],
    );

    const { snapshot } = await readSecuritySnapshot(client);
    expect(snapshot.invalidStorageObjects).toContainEqual(expect.objectContaining({ name }));
    expect(() => auditPlanASecuritySnapshot(snapshot)).toThrow(/Storage object contract/iu);
  });

  it("rejects canonical-looking PDF and PNG objects without database ownership", async () => {
    const validObjects = [
      [`${editionId}/${fileId}/valid.pdf`, { mimetype: "application/pdf", size: 10 }],
      [`${editionId}/${runId}/pages/5.png`, { mimetype: "image/png", size: 20 }],
    ] as const;
    for (const [name, metadata] of validObjects) {
      await client.query(
        "insert into storage.objects (bucket_id, name, metadata) values ('textbooks', $1, $2::jsonb)",
        [name, JSON.stringify(metadata)],
      );
    }

    const { snapshot } = await readSecuritySnapshot(client);
    expect(snapshot.invalidStorageObjects).not.toEqual(expect.arrayContaining(
      validObjects.map(([name]) => expect.objectContaining({ name })),
    ));
    expect(snapshot.orphanStorageObjects).toEqual(expect.arrayContaining(
      validObjects.map(([name]) => expect.objectContaining({ name })),
    ));
    expect(() => auditPlanASecuritySnapshot(snapshot)).toThrow(/orphan Storage object/iu);
  });

  it("treats an exact textbook asset storage reference as ownership in both audit directions", async () => {
    const unique = crypto.randomUUID();
    const series = await client.query<{ id: string }>(
      `insert into textbook_series (slug, name_vi) values ($1, 'Asset audit') returning id`,
      [`asset-audit-${unique}`],
    );
    const textbook = await client.query<{ id: string }>(
      `insert into textbooks
         (series_id, education_level_code, grade_id, subject_id, title, normalized_title)
       values ($1, 'primary', 1, '11111111-1111-1111-1111-111111111111', 'Asset audit', $2)
       returning id`,
      [series.rows[0]!.id, `asset-audit-${unique}`],
    );
    const edition = await client.query<{ id: string }>(
      `insert into textbook_editions (textbook_id, edition_label) values ($1, 'Asset audit') returning id`,
      [textbook.rows[0]!.id],
    );
    const fileId = crypto.randomUUID();
    const file = await client.query<{ id: string }>(
      `insert into textbook_files
         (id, edition_id, storage_path, original_filename, mime_type, size_bytes, sha256,
          extraction_status, extraction_version, reservation_key, reservation_expires_at)
       values ($1, $2, $3, 'asset.pdf', 'application/pdf', 10, $4,
               'ready', 'textbook-ingest-v1', $5, now() + interval '1 day') returning id`,
      [fileId, edition.rows[0]!.id, `${edition.rows[0]!.id}/${fileId}/asset.pdf`, "a".repeat(64), `asset:${unique}`],
    );
    const run = await client.query<{ id: string }>(
      `insert into textbook_ingestion_runs (file_id, pipeline_version, status, stage, job_id)
       values ($1, 'textbook-ingest-v1', 'queued', 'queued', $2) returning id`,
      [file.rows[0]!.id, `asset:${unique}`],
    );
    const page = await client.query<{ id: string }>(
      `insert into textbook_pages
         (edition_id, file_id, ingestion_run_id, pdf_page_number, content_hash)
       values ($1, $2, $3, 1, $4) returning id`,
      [edition.rows[0]!.id, file.rows[0]!.id, run.rows[0]!.id, `asset-page-${unique}`],
    );
    const assetId = crypto.randomUUID();
    const objectName = `${edition.rows[0]!.id}/${run.rows[0]!.id}/assets/${assetId}.png`;
    await client.query(
      `insert into textbook_assets (id, page_id, asset_type, bbox, storage_path, storage_size_bytes, content_hash)
       values ($1, $2, 'image', '{}'::jsonb, $3, 20, $4)`,
      [assetId, page.rows[0]!.id, objectName, "b".repeat(64)],
    );
    await client.query(
      `insert into storage.objects (bucket_id, name, metadata)
       values ('textbooks', $1, '{"mimetype":"image/png","size":20}'::jsonb)`,
      [objectName],
    );

    const { snapshot } = await readSecuritySnapshot(client);
    expect(snapshot.orphanStorageObjects).not.toContainEqual(expect.objectContaining({ name: objectName }));
    expect(snapshot.missingStorageObjects).not.toContainEqual(expect.objectContaining({ name: objectName }));
  });
});
