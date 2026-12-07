import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// @ts-ignore Plain ESM audit is exercised against an exact disposable PostgreSQL database.
import { readSystemCertificationAudit, readSystemCertificationPreparationAudit, readSystemCertificationVerifierPage, readVerifiedSystemCertificationIds } from "../scripts/textbook-system-certification-audit.mjs";
import {
  assertSystemCertificationAuditDisposablePreflight,
  assertSystemCertificationAuditDisposableTarget,
} from "./support/system-certification-audit-disposable-target.js";

const enabled = process.env.RUN_DB_INTEGRATION === "1"
  && process.env.RUN_SYSTEM_CERTIFICATION_AUDIT_SET_BASED === "1";
const connectionString = process.env.DATABASE_URL;
const GENERATED_HEADER_PREFIX = "20000000-0000-4000-8000-";

function generatedId(prefix: "10000000" | "20000000", index: number): string {
  return `${prefix}-0000-4000-8000-${String(index).padStart(12, "0")}`;
}

describe.runIf(enabled)("set-based system certification verifier audit", () => {
  let client: pg.Client;
  let fixtureInstalled = false;
  let originalVerifierDefinition: string | undefined;
  let originalCurrentnessDefinition: string | undefined;
  let preservedHeaders: Array<{
    id: string;
    status: string;
    certificationHash: string | null;
    certifiedAt: Date | null;
    errorCode: string | null;
  }> = [];

  beforeAll(async () => {
    if (!connectionString) throw new Error("DATABASE_URL is required");
    client = new pg.Client({ connectionString });
    assertSystemCertificationAuditDisposableTarget(
      connectionString,
      (client as unknown as { connectionParameters: Record<string, unknown> }).connectionParameters,
      process.env.SGK_SYSTEM_CERTIFICATION_AUDIT_TEST_TARGET_ID,
    );
    await client.connect();
    const expectedMigrationChecksum = createHash("sha256").update(await readFile(
      new URL("../migrations/0071_sgk_system_verifier_execution_boundary.sql", import.meta.url),
    )).digest("hex");
    const preflight = await client.query<{
      database: string;
      ledgerCount: number;
      ledgerTail: string;
      migrationChecksum: string;
      requiredTables: number;
      headers: number;
      certifiedHeaders: number;
      aliases: number;
      verifiedHeaders: number;
    }>(
      `select current_database() as database,
              (select count(*)::int from app_migrations.schema_migrations) as "ledgerCount",
              (select filename from app_migrations.schema_migrations order by filename desc limit 1) as "ledgerTail",
              (select checksum from app_migrations.schema_migrations
                where filename='0071_sgk_system_verifier_execution_boundary.sql') as "migrationChecksum",
              (select count(*)::int from (values
                (to_regclass('public.textbook_system_source_classifications')),
                (to_regclass('public.textbook_system_lesson_certifications')),
                (to_regclass('public.textbook_system_certification_pages')),
                (to_regclass('public.textbook_system_certification_chunks')),
                (to_regclass('public.textbook_system_certification_assets')),
                (to_regclass('public.textbook_system_certification_jobs')),
                (to_regclass('private.textbook_system_certification_duplicate_aliases'))
              ) required(oid) where oid is not null) as "requiredTables",
              (select count(*)::int from public.textbook_system_lesson_certifications) as headers,
              (select count(*)::int from public.textbook_system_lesson_certifications
                where status='certified') as "certifiedHeaders",
              (select count(*)::int from private.textbook_system_certification_duplicate_aliases) as aliases,
              (select count(*)::int from public.textbook_system_lesson_certifications header
                where public.verify_textbook_system_grounding_package(header.id)) as "verifiedHeaders"`,
    );
    assertSystemCertificationAuditDisposablePreflight(preflight.rows[0]!,expectedMigrationChecksum);
    originalVerifierDefinition = (await client.query<{ definition: string }>(
      "select pg_catalog.pg_get_functiondef('public.verify_textbook_system_grounding_package(uuid)'::pg_catalog.regprocedure) as definition",
    )).rows[0]?.definition;
    originalCurrentnessDefinition = (await client.query<{ definition: string }>(
      "select pg_catalog.pg_get_functiondef('private.textbook_system_certification_source_is_current(uuid,uuid,uuid,uuid,uuid,text,text)'::pg_catalog.regprocedure) as definition",
    )).rows[0]?.definition;
    if (!originalVerifierDefinition || !originalCurrentnessDefinition) {
      throw new Error("system_certification_audit_disposable_verifier_missing");
    }
    preservedHeaders = (await client.query<{
      id: string;
      status: string;
      certificationHash: string | null;
      certifiedAt: Date | null;
      errorCode: string | null;
    }>(
      `select id,status,certification_hash as "certificationHash",certified_at as "certifiedAt",
              error_code as "errorCode"
         from public.textbook_system_lesson_certifications order by id`,
    )).rows;
    await client.query("begin");
    try {
      await client.query("set local session_replication_role=replica");
      await client.query(
        `update public.textbook_system_lesson_certifications
            set status='failed',certification_hash=null,certified_at=null,error_code='audit_fixture_excluded'`,
      );
      await client.query(
        `with base as (
           select header.*
             from public.textbook_system_lesson_certifications header
            where not exists (
              select 1 from private.textbook_system_certification_duplicate_aliases alias
               where alias.certification_id=header.id
            )
            order by header.id limit 1
         )
         insert into public.textbook_lessons
           (id,edition_id,chapter_title,lesson_code,lesson_title,page_start,page_end,sort_order,source)
         select ('10000000-0000-4000-8000-' || pg_catalog.lpad(series::text,12,'0'))::uuid,
                base.edition_id,base.chapter_title,base.lesson_code,base.lesson_title,
                base.page_start,base.page_end,10000+series,'manual'
           from base cross join pg_catalog.generate_series(1,10001) series`,
      );
      await client.query(
        `with base as (
           select header.*
             from public.textbook_system_lesson_certifications header
            where header.error_code='audit_fixture_excluded'
              and not exists (
                select 1 from private.textbook_system_certification_duplicate_aliases alias
                 where alias.certification_id=header.id
              )
            order by header.id limit 1
         )
         insert into public.textbook_system_lesson_certifications
           (id,edition_id,lesson_id,file_id,ingestion_run_id,preparation_run_id,
            lesson_title,chapter_title,lesson_code,page_start,page_end,certification_version,
            source_fingerprint,capabilities,status,certification_hash,certified_at)
         select ('20000000-0000-4000-8000-' || pg_catalog.lpad(series::text,12,'0'))::uuid,
                base.edition_id,
                ('10000000-0000-4000-8000-' || pg_catalog.lpad(series::text,12,'0'))::uuid,
                base.file_id,base.ingestion_run_id,base.preparation_run_id,
                base.lesson_title,base.chapter_title,base.lesson_code,base.page_start,base.page_end,
                base.certification_version,base.source_fingerprint,base.capabilities,
                'certified',pg_catalog.repeat('a',64),pg_catalog.clock_timestamp()
           from base cross join pg_catalog.generate_series(1,10001) series`,
      );
      await client.query("commit");
      fixtureInstalled = true;
    } catch (error) {
      await client.query("rollback");
      throw error;
    }
    await installCountingVerifier();
  }, 60_000);

  afterAll(async () => {
    if (!client) return;
    await client.query("rollback").catch(() => undefined);
    try {
      if (fixtureInstalled) {
        await client.query("begin");
        try {
          await client.query("set local session_replication_role=replica");
          await client.query(
            "delete from public.textbook_system_lesson_certifications where id::text like '20000000-0000-4000-8000-%'",
          );
          await client.query(
            "delete from public.textbook_lessons where id::text like '10000000-0000-4000-8000-%'",
          );
          for (const header of preservedHeaders) {
            await client.query(
              `update public.textbook_system_lesson_certifications
                  set status=$2,certification_hash=$3,certified_at=$4,error_code=$5
                where id=$1`,
              [header.id,header.status,header.certificationHash,header.certifiedAt,header.errorCode],
            );
          }
          await client.query("commit");
        } catch (error) {
          await client.query("rollback").catch(() => undefined);
          throw error;
        }
      }
      if (originalVerifierDefinition) await client.query(originalVerifierDefinition);
      if (originalCurrentnessDefinition) await client.query(originalCurrentnessDefinition);
    } finally {
      await client.end();
    }
  });

  async function installCountingVerifier(): Promise<void> {
    await client.query(
      `create or replace function public.verify_textbook_system_grounding_package(target_certification_id uuid)
       returns boolean language plpgsql volatile security invoker set search_path=''
       as $function$
       declare calls integer;
       declare ordinal_value bigint;
       begin
         calls := coalesce(nullif(
           pg_catalog.current_setting('sgk.audit_verifier_calls',true),''),'0')::integer + 1;
         perform pg_catalog.set_config('sgk.audit_verifier_calls',calls::text,false);
         ordinal_value := pg_catalog.right(target_certification_id::text,12)::bigint;
         if ordinal_value=500 then return false; end if;
         if ordinal_value=501 then return null; end if;
         return true;
       end
       $function$`,
    );
    await client.query(
      `create or replace function private.textbook_system_certification_source_is_current(
         requested_edition_id uuid,requested_lesson_id uuid,requested_file_id uuid,
         requested_ingestion_run_id uuid,requested_preparation_run_id uuid,
         requested_source_fingerprint text,requested_certification_version text
       ) returns boolean language plpgsql volatile security invoker set search_path=''
       as $function$
       declare calls integer;
       declare ordinal_value bigint;
       declare mode text;
       begin
         calls := coalesce(nullif(
           pg_catalog.current_setting('sgk.audit_currentness_calls',true),''),'0')::integer + 1;
         perform pg_catalog.set_config('sgk.audit_currentness_calls',calls::text,false);
         ordinal_value := pg_catalog.right(requested_lesson_id::text,12)::bigint;
         mode := coalesce(pg_catalog.current_setting('sgk.audit_currentness_mode',true),'all');
         if mode='none' then return false; end if;
         if mode='interspersed' then return ordinal_value <= 29 and ordinal_value % 3 = 1; end if;
         return true;
       end
       $function$`,
    );
  }

  async function setActiveCandidateCount(count: number): Promise<void> {
    await client.query("begin");
    try {
      await client.query("set local session_replication_role=replica");
      await client.query(
        `update public.textbook_system_lesson_certifications
            set status=case when pg_catalog.right(id::text,12)::bigint <= $1 then 'certified' else 'failed' end,
                certification_hash=case when pg_catalog.right(id::text,12)::bigint <= $1
                  then pg_catalog.repeat('a',64) else null end,
                certified_at=case when pg_catalog.right(id::text,12)::bigint <= $1
                  then pg_catalog.clock_timestamp() else null end,
                error_code=case when pg_catalog.right(id::text,12)::bigint <= $1
                  then null else 'audit_fixture_inactive' end
          where id::text like $2`,
        [count,`${GENERATED_HEADER_PREFIX}%`],
      );
      await client.query("commit");
    } catch (error) {
      await client.query("rollback");
      throw error;
    }
  }

  async function verifierCalls(): Promise<number> {
    return Number((await client.query<{ calls: string }>(
      "select pg_catalog.current_setting('sgk.audit_verifier_calls',true) as calls",
    )).rows[0]?.calls ?? 0);
  }

  async function resetVerifierCalls(): Promise<void> {
    await client.query("select pg_catalog.set_config('sgk.audit_verifier_calls','0',false)");
  }

  async function currentnessCalls(): Promise<number> {
    return Number((await client.query<{ calls: string }>(
      "select pg_catalog.current_setting('sgk.audit_currentness_calls',true) as calls",
    )).rows[0]?.calls ?? 0);
  }

  async function resetCurrentnessCalls(mode = "all"): Promise<void> {
    await client.query("select pg_catalog.set_config('sgk.audit_currentness_calls','0',false)");
    await client.query("select pg_catalog.set_config('sgk.audit_currentness_mode',$1,false)",[mode]);
  }

  async function readInRepeatableSnapshot() {
    await client.query("begin isolation level repeatable read read only");
    await client.query("set local statement_timeout='60000ms'");
    try {
      const result = await readVerifiedSystemCertificationIds(client);
      await client.query("commit");
      return result;
    } catch (error) {
      await client.query("rollback");
      throw error;
    }
  }

  it("preserves preparation counts without multiplying shared pages by chunks", async () => {
    const before = await readSystemCertificationPreparationAudit(client);
    await client.query("begin");
    try {
      await client.query("set local session_replication_role=replica");
      await client.query(
        `with base as (
           select edition_id,file_id,ingestion_run_id from public.textbook_system_lesson_certifications order by id limit 1
         ) insert into public.textbook_ai_preparation_runs
           (id,edition_id,file_id,ingestion_run_id,normalization_version,source_fingerprint,status)
         select fixture.id,base.edition_id,base.file_id,base.ingestion_run_id,
                fixture.normalization_version,fixture.source_fingerprint,fixture.status
           from base cross join (values
             ('30000000-0000-4000-8000-000000000001'::uuid,'audit-prep-one',repeat('1',64),'completed'),
             ('30000000-0000-4000-8000-000000000002'::uuid,'audit-prep-two',repeat('2',64),'failed')
           ) fixture(id,normalization_version,source_fingerprint,status)`,
      );
      await client.query(
        `with base as (
           select edition_id,file_id,ingestion_run_id from public.textbook_system_lesson_certifications order by id limit 1
         ) insert into public.textbook_pages
           (id,edition_id,file_id,ingestion_run_id,pdf_page_number,raw_text,normalized_text,content_hash)
         select fixture.id,base.edition_id,base.file_id,base.ingestion_run_id,
                fixture.page_number,fixture.normalized_text,fixture.normalized_text,fixture.content_hash
           from base cross join (values
             ('30000000-0000-4000-8000-000000000011'::uuid,598,'page one',repeat('a',64)),
             ('30000000-0000-4000-8000-000000000012'::uuid,599,'page two',repeat('b',64)),
             ('30000000-0000-4000-8000-000000000013'::uuid,600,'',repeat('c',64))
           ) fixture(id,page_number,normalized_text,content_hash)`,
      );
      await client.query(
        `insert into public.textbook_ai_prepared_chunks
           (id,preparation_run_id,chunk_index,source_page_id,source_page_content_hash,
            pdf_page_number,source_char_start,source_char_end,source_text,content,
            normalized_content,content_hash,token_count,quality_status,quality_reasons,
            retrieval_eligible,duplicate_of_chunk_index)
         select fixture.id,fixture.preparation_run_id,fixture.chunk_index,fixture.source_page_id,
                fixture.page_hash,fixture.page_number,0,8,'fixture','fixture',
                'fixture',fixture.content_hash,1,fixture.quality_status,fixture.quality_reasons,
                fixture.retrieval_eligible,fixture.duplicate_of
           from (values
             ('30000000-0000-4000-8000-000000000021'::uuid,'30000000-0000-4000-8000-000000000001'::uuid,0,'30000000-0000-4000-8000-000000000011'::uuid,repeat('a',64),598,repeat('d',64),'clean',array[]::text[],true,null::int),
             ('30000000-0000-4000-8000-000000000022'::uuid,'30000000-0000-4000-8000-000000000001'::uuid,1,'30000000-0000-4000-8000-000000000011'::uuid,repeat('a',64),598,repeat('e',64),'clean',array['duplicate_text']::text[],false,0),
             ('30000000-0000-4000-8000-000000000023'::uuid,'30000000-0000-4000-8000-000000000001'::uuid,2,'30000000-0000-4000-8000-000000000012'::uuid,repeat('b',64),599,repeat('f',64),'needs_review',array['formula_source_unreviewed']::text[],true,null::int),
             ('30000000-0000-4000-8000-000000000024'::uuid,'30000000-0000-4000-8000-000000000002'::uuid,0,'30000000-0000-4000-8000-000000000012'::uuid,repeat('b',64),599,repeat('3',64),'clean',array['visual_source_unreviewed']::text[],true,null::int),
             ('30000000-0000-4000-8000-000000000025'::uuid,'30000000-0000-4000-8000-000000000002'::uuid,1,'30000000-0000-4000-8000-000000000013'::uuid,repeat('c',64),600,repeat('4',64),'needs_review',array['duplicate_text']::text[],false,0)
           ) fixture(id,preparation_run_id,chunk_index,source_page_id,page_hash,page_number,
             content_hash,quality_status,quality_reasons,retrieval_eligible,duplicate_of)`,
      );

      let preparationSql = "";
      const after = await readSystemCertificationPreparationAudit({
        query: async (sql: string) => {
          preparationSql = sql;
          return client.query(sql);
        },
      });
      expect(after).toEqual({
        completedRuns: Number(before.completedRuns) + 1,
        pagesWithText: Number(before.pagesWithText) + 2,
        cleanChunks: Number(before.cleanChunks) + 3,
        trustedTextChunks: Number(before.trustedTextChunks) + 3,
      });
      const plan = (await client.query(`explain (analyze,costs off,format json) ${preparationSql}`)).rows[0]!["QUERY PLAN"][0].Plan;
      const scans: Array<{ relation?: string; loops?: number }> = [];
      const visit = (node: Record<string,unknown>) => {
        scans.push({ relation: node["Relation Name"] as string | undefined,loops: node["Actual Loops"] as number | undefined });
        for (const child of (node.Plans as Array<Record<string,unknown>> | undefined) ?? []) visit(child);
      };
      visit(plan);
      expect(scans.filter(({ relation }) => relation === "textbook_pages")).toEqual([
        expect.objectContaining({ loops: 1 }),
      ]);
      expect(scans.filter(({ relation }) => relation === "textbook_ai_prepared_chunks")).toEqual([
        expect.objectContaining({ loops: 1 }),
      ]);
    } finally {
      await client.query("rollback");
    }
    expect(await readSystemCertificationPreparationAudit(client)).toEqual(before);
  },60_000);

  it("executes 24/25 boundaries without executing the 26th sentinel", async () => {
    for (const count of [24,25]) {
      await setActiveCandidateCount(count);
      await resetVerifierCalls();
      await resetCurrentnessCalls();
      await client.query("begin isolation level repeatable read read only");
      const page = await readSystemCertificationVerifierPage(client);
      expect(page).toHaveLength(count);
      expect(page.every(({ verified }: { verified: boolean | null }) => verified === true)).toBe(true);
      expect(await verifierCalls()).toBe(count);
      expect(await currentnessCalls()).toBe(count);
      await client.query("commit");
    }

    await setActiveCandidateCount(26);
    await resetVerifierCalls();
    await resetCurrentnessCalls();
    await client.query("begin isolation level repeatable read read only");
    const page = await readSystemCertificationVerifierPage(client);
    expect(page).toHaveLength(26);
    expect(page.at(-1)).toMatchObject({
      certificationId: generatedId("20000000",26),ordinal: 26,pageTotal: 26,verified: null,
    });
    expect(await verifierCalls()).toBe(25);
    expect(await currentnessCalls()).toBe(25);
    await client.query("commit");
  }, 60_000);

  it("verifies exact ordered 708/999/1000/1001 multi-page candidate sets", async () => {
    for (const count of [708,999,1_000,1_001]) {
      await setActiveCandidateCount(count);
      await resetVerifierCalls();
      const result = await readInRepeatableSnapshot();
      expect(result).toMatchObject({ candidateCount: count,falseCount: 1,errorCount: 1 });
      expect(result.verifiedIds).toHaveLength(count - 2);
      expect(result.verifiedIds).toEqual([...result.verifiedIds].sort());
      expect(new Set(result.verifiedIds).size).toBe(count - 2);
      expect(result.verifiedIds).toEqual(Array.from({ length: count }, (_, index) => index + 1)
        .filter((ordinal) => ordinal !== 500 && ordinal !== 501)
        .map((ordinal) => generatedId("20000000",ordinal)));
      expect(await verifierCalls()).toBe(count);
    }
  }, 60_000);

  it("continues across interspersed ineligible raw headers without evaluating sentinels", async () => {
    await setActiveCandidateCount(53);
    await resetVerifierCalls();
    await resetCurrentnessCalls("interspersed");
    try {
      const result = await readInRepeatableSnapshot();
      const eligibleIds = Array.from({ length: 29 }, (_, index) => index + 1)
        .filter((ordinal) => ordinal % 3 === 1)
        .map((ordinal) => generatedId("20000000",ordinal));
      expect(result).toEqual({ verifiedIds: eligibleIds,candidateCount: eligibleIds.length,
        falseCount: 0,errorCount: 0,rawHeaderCount: 53 });
      expect(await currentnessCalls()).toBe(53);
      expect(await verifierCalls()).toBe(eligibleIds.length);
    } finally {
      await resetCurrentnessCalls();
    }
  });

  it("reuses the verified ID authority downstream without another currentness evaluation", async () => {
    await setActiveCandidateCount(53);
    await resetVerifierCalls();
    await resetCurrentnessCalls("interspersed");
    const statements: string[] = [];
    try {
      const report = await readSystemCertificationAudit({
        query: async (statement: string,parameters?: unknown[]) => {
          statements.push(statement);
          return client.query(statement,parameters);
        },
      });
      expect(report.certification).toMatchObject({
        current: 10,
        verifierCandidates: 10,
        verifierFalse: 0,
        verifierErrors: 0,
      });
      expect(await currentnessCalls()).toBe(53);
      expect(await verifierCalls()).toBe(10);
      const downstream = statements.filter((statement) =>
        statement.includes("current_system as")
          || statement.includes("count(*) filter (where header.capabilities"));
      expect(downstream).toHaveLength(2);
      expect(downstream.every((statement) =>
        statement.includes("verified_system_ids as materialized")
          && !statement.includes("private.textbook_system_certification_source_is_current")))
        .toBe(true);
    } finally {
      await resetCurrentnessCalls();
    }
  });

  it("holds one repeatable-read snapshot while a concurrent activation commits", async () => {
    await setActiveCandidateCount(25);
    await client.query("begin isolation level repeatable read read only");
    const before = await readSystemCertificationVerifierPage(client);
    const concurrent = new pg.Client({ connectionString });
    await concurrent.connect();
    try {
      await concurrent.query("begin");
      await concurrent.query("set local session_replication_role=replica");
      await concurrent.query(
        `update public.textbook_system_lesson_certifications
            set status='certified',certification_hash=pg_catalog.repeat('a',64),
                certified_at=pg_catalog.clock_timestamp(),error_code=null
          where id=$1`,
        [generatedId("20000000",26)],
      );
      await concurrent.query("commit");
    } finally {
      await concurrent.end();
    }
    const after = await readSystemCertificationVerifierPage(client);
    expect(before).toHaveLength(25);
    expect(after).toHaveLength(25);
    await client.query("commit");

    await client.query("begin isolation level repeatable read read only");
    const fresh = await readSystemCertificationVerifierPage(client);
    expect(fresh).toHaveLength(26);
    expect(fresh.at(-1)).toMatchObject({ certificationId: generatedId("20000000",26),verified: null });
    await client.query("commit");
  });

  it("accepts exactly 5000 and rejects 5001 without invoking the extra candidate", async () => {
    await setActiveCandidateCount(5000);
    await resetVerifierCalls();
    await resetCurrentnessCalls();
    const accepted = await readInRepeatableSnapshot();
    expect(accepted).toMatchObject({ candidateCount: 5000, falseCount: 1, errorCount: 1 });
    expect(accepted.verifiedIds).toHaveLength(4998);
    expect(accepted.verifiedIds.at(0)).toBe(generatedId("20000000",1));
    expect(accepted.verifiedIds.at(-1)).toBe(generatedId("20000000",5000));
    expect(new Set(accepted.verifiedIds).size).toBe(4998);
    expect(accepted.verifiedIds).toEqual(Array.from({ length: 5000 }, (_, index) => index + 1)
      .filter((ordinal) => ordinal !== 500 && ordinal !== 501)
      .map((ordinal) => generatedId("20000000",ordinal)));
    expect(await verifierCalls()).toBe(5000);
    expect(await currentnessCalls()).toBe(5000);

    await setActiveCandidateCount(5001);
    await resetVerifierCalls();
    await resetCurrentnessCalls();
    await client.query("begin isolation level repeatable read read only");
    try {
      await expect(readVerifiedSystemCertificationIds(client)).rejects.toThrow(
        "system_certification_verifier_candidate_limit_exceeded:5001",
      );
      expect(await verifierCalls()).toBe(5000);
      expect(await currentnessCalls()).toBe(5001);
    } finally {
      await client.query("rollback");
    }
    expect((await client.query("select 1 as healthy")).rows[0]).toEqual({ healthy: 1 });
  }, 180_000);

  it("rejects the 10001st raw header without evaluating it or invoking a verifier", async () => {
    await setActiveCandidateCount(10_001);
    await resetVerifierCalls();
    await resetCurrentnessCalls("none");
    try {
      await client.query("begin isolation level repeatable read read only");
      await expect(readVerifiedSystemCertificationIds(client)).rejects.toThrow(
        "system_certification_verifier_raw_header_limit_exceeded:10001",
      );
      expect(await currentnessCalls()).toBe(10_000);
      expect(await verifierCalls()).toBe(0);
    } finally {
      await client.query("rollback");
      await resetCurrentnessCalls();
    }
  }, 180_000);

  it("rolls back real verifier SQL errors and verifier statement timeouts", async () => {
    await setActiveCandidateCount(1);
    await client.query(
      `create or replace function public.verify_textbook_system_grounding_package(target_certification_id uuid)
       returns boolean language plpgsql volatile security invoker set search_path=''
       as $function$ begin raise exception 'audit_fixture_verifier_error'; end $function$`,
    );
    await expect(readSystemCertificationAudit(client)).rejects.toThrow("audit_fixture_verifier_error");
    expect((await client.query("select 1 as healthy")).rows[0]).toEqual({ healthy: 1 });

    await client.query(
      `create or replace function public.verify_textbook_system_grounding_package(target_certification_id uuid)
       returns boolean language plpgsql volatile security invoker set search_path=''
       as $function$ begin perform pg_catalog.pg_sleep(0.05); return true; end $function$`,
    );
    let verifierQueryTightened = false;
    const boundedClient = {
      query: async (text: string, values?: unknown[]) => {
        if (text.includes("raw_certified_keys as materialized")) {
          verifierQueryTightened = true;
          await client.query("set local statement_timeout='10ms'");
        }
        return client.query(text, values);
      },
    };
    await expect(readSystemCertificationAudit(boundedClient)).rejects.toMatchObject({ code: "57014" });
    expect(verifierQueryTightened).toBe(true);
    expect((await client.query("select 1 as healthy")).rows[0]).toEqual({ healthy: 1 });
  }, 60_000);
});
