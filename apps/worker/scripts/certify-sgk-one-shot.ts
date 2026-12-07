/**
 * Exact-ID, concurrency-one production backfill runner. It executes only the
 * deterministic certification worker and prints IDs, counts, hashes, and
 * stable reason codes; it never prints source content.
 */
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import pg from "pg";

import {
  createSystemCertificationEditionScopeHash,
  readSystemCertificationCorpusFingerprint,
  reconcileSystemCertificationJobs,
  SYSTEM_CERTIFICATION_STRICT_BACKFILL_SCOPE,
  type SystemCertificationDispatchJob,
} from "@soanday/db";

import { runCertifyTextbookLesson } from "../src/jobs/certify-textbook-lesson.js";
import {
  assertOperatorAuthorization,
  connectVerifiedRemotePostgresClient,
  contentFreeOperatorError,
  createVerifiedRemotePostgresPool,
  resolveAndPinRemotePostgresEndpoint,
  splitOperatorTargetArgs,
  type RemoteOperatorTarget,
  verifyRemotePostgresSession,
} from "../src/textbooks/operator-target.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const SHA256 = /^[a-f0-9]{64}$/u;

export type OneShotArgs = {
  jobIds: string[];
  expectedAuditFingerprint: string;
  expectedEditionScopeHash: string;
  scope: typeof SYSTEM_CERTIFICATION_STRICT_BACKFILL_SCOPE;
};

export function parseOneShotArgs(argv: string[]): OneShotArgs {
  const values = new Map<string, string>();
  const allowed = new Set([
    "job-ids",
    "expected-audit-fingerprint",
    "expected-edition-scope-hash",
    "scope",
  ]);
  for (const argument of argv) {
    const match = /^--([a-z-]+)=(.+)$/u.exec(argument);
    if (!match || !allowed.has(match[1]!) || values.has(match[1]!)) {
      throw new Error("one_shot_arguments_invalid");
    }
    values.set(match[1]!, match[2]!);
  }
  const expectedAuditFingerprint = values.get("expected-audit-fingerprint");
  const expectedEditionScopeHash = values.get("expected-edition-scope-hash");
  const scope = values.get("scope");
  if (!SHA256.test(expectedAuditFingerprint ?? "")
    || !SHA256.test(expectedEditionScopeHash ?? "")
    || scope !== SYSTEM_CERTIFICATION_STRICT_BACKFILL_SCOPE) {
    throw new Error("one_shot_exact_fences_required");
  }
  const rawJobIds = values.get("job-ids")?.split(",") ?? [];
  const jobIds = [...new Set(rawJobIds.map((id) => id.toLowerCase()))].sort();
  if (rawJobIds.length < 1 || rawJobIds.length > 25 || jobIds.length !== rawJobIds.length
    || jobIds.some((id) => !UUID.test(id))) {
    throw new Error("one_shot_job_ids_invalid");
  }
  return {
    jobIds,
    expectedAuditFingerprint: expectedAuditFingerprint!,
    expectedEditionScopeHash: expectedEditionScopeHash!,
    scope,
  };
}

export async function resolveOneShotRemoteDatabase(
  databaseUrl: string,
  target: RemoteOperatorTarget,
  dependencies: Parameters<typeof resolveAndPinRemotePostgresEndpoint>[2] = {},
): Promise<Awaited<ReturnType<typeof resolveAndPinRemotePostgresEndpoint>>> {
  return resolveAndPinRemotePostgresEndpoint(databaseUrl, target, dependencies);
}

type SnapshotRow = { editionId: string };
type PreflightRow = {
  jobId: string;
  status: string;
  headerStatus: string;
  runnableLifecycle: boolean;
  currentSource: boolean;
  preexistingClassification: boolean;
  currentHuman: boolean;
  trustedText: boolean;
};

export function isOneShotLifecycleRunnable(input: { status: string; due: boolean }): boolean {
  return input.due && ["pending", "dispatching", "dispatched", "processing"].includes(input.status);
}

async function contentFreeStateHash(client: pg.Client, relation: string): Promise<string> {
  if (relation !== "textbook_lesson_publications" && relation !== "textbook_system_source_classifications") {
    throw new Error("one_shot_hash_relation_invalid");
  }
  const result = await client.query<{ digest: string }>(
    `select pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
       coalesce(pg_catalog.jsonb_agg(to_jsonb(source) order by source.id)::text, '[]'),
       'utf8'), 'sha256'), 'hex') as digest
     from public.${relation} source`,
  );
  return result.rows[0]!.digest;
}

function stableReason(error: unknown): string {
  const value = error instanceof Error ? error.message : String(error ?? "one_shot_failed");
  return value.replaceAll(/[^a-zA-Z0-9_-]/gu, "_").slice(0, 100) || "one_shot_failed";
}

type OneShotPhaseHandle<T> = {
  state: T;
  close: () => Promise<void>;
};

type OneShotReadbackHandle<T> = {
  result: T;
  close: () => Promise<void>;
};

export async function runSeparatedOneShotPhases<TPreflight, TWork, TResult>(phases: {
  preflight: () => Promise<OneShotPhaseHandle<TPreflight>>;
  work: (state: TPreflight) => Promise<TWork>;
  readback: (state: TPreflight, work: TWork) => Promise<OneShotReadbackHandle<TResult>>;
}): Promise<TResult> {
  const preflight = await phases.preflight();
  try {
    // The preflight connection must not remain idle while per-job worker
    // connections run. Remote poolers may terminate such idle clients.
  } finally {
    await preflight.close();
  }
  const work = await phases.work(preflight.state);
  const readback = await phases.readback(preflight.state, work);
  try {
    return readback.result;
  } finally {
    await readback.close();
  }
}

export async function runOneShotSequence(
  args: OneShotArgs,
  execute: (single: OneShotArgs) => Promise<Record<string, unknown>>,
  report: (sequence: number, result: Record<string, unknown>) => void = () => undefined,
): Promise<{
  requestedJobs: number;
  attemptedJobs: number;
  completedJobs: number;
  anomalyCount: number;
  stoppedEarly: boolean;
}> {
  let attemptedJobs = 0;
  let completedJobs = 0;
  let anomalyCount = 0;
  let stoppedEarly = false;
  for (const jobId of args.jobIds) {
    const result = await execute({ ...args, jobIds: [jobId] });
    attemptedJobs += 1;
    report(attemptedJobs, result);
    const currentAnomalies = Number(result.anomalyCount);
    const currentStopped = result.stoppedEarly === true;
    if (!Number.isSafeInteger(currentAnomalies) || currentAnomalies < 0) {
      throw new Error("one_shot_sequence_result_invalid");
    }
    anomalyCount += currentAnomalies;
    if (currentAnomalies !== 0 || currentStopped) {
      stoppedEarly = true;
      break;
    }
    completedJobs += 1;
  }
  return {
    requestedJobs: args.jobIds.length,
    attemptedJobs,
    completedJobs,
    anomalyCount,
    stoppedEarly,
  };
}

export async function runOneShot(
  args: OneShotArgs,
  remoteDatabase: { connectionConfig: pg.ClientConfig; target: RemoteOperatorTarget },
): Promise<Record<string, unknown>> {
  const { connectionConfig, target } = remoteDatabase;
  return runSeparatedOneShotPhases({
    preflight: async () => {
      const client = await connectVerifiedRemotePostgresClient(connectionConfig, target);
      try {
        const auditFingerprint = await readSystemCertificationCorpusFingerprint(client);
        if (auditFingerprint !== args.expectedAuditFingerprint) {
          throw new Error("one_shot_audit_fingerprint_changed");
        }
        const frozen = await client.query<SnapshotRow>(
      `select classification.edition_id as "editionId"
         from public.textbook_system_source_classifications classification
        where classification.classification_version = 'sgk-system-cert-v1'
          and classification.source_kind = 'lesson_book'
          and classification.created_at < timestamptz '2026-08-26 01:00:00+00'
        order by classification.edition_id`,
    );
        const editionIds = frozen.rows.map((row) => row.editionId);
        if (editionIds.length !== 50
          || createSystemCertificationEditionScopeHash(editionIds) !== args.expectedEditionScopeHash) {
          throw new Error("one_shot_frozen_edition_scope_changed");
        }
        const preflight = await client.query<PreflightRow>(
      `select job.id as "jobId", job.status, header.status as "headerStatus",
              case
                when job.status = 'pending' then job.next_attempt_at <= clock_timestamp()
                when job.status = 'dispatching' then job.lease_expires_at <= clock_timestamp()
                when job.status = 'dispatched' then job.next_attempt_at <= clock_timestamp()
                when job.status = 'processing' then job.lease_expires_at <= clock_timestamp()
                else false
              end as "runnableLifecycle",
              private.textbook_system_certification_source_is_current(
                header.edition_id, header.lesson_id, header.file_id, header.ingestion_run_id,
                header.preparation_run_id, header.source_fingerprint, header.certification_version
              ) as "currentSource",
              header.edition_id = any($2::uuid[]) as "preexistingClassification",
              (
                private.textbook_system_certification_duplicate_alias_is_eligible(
                  header.edition_id,header.lesson_id,header.file_id,header.ingestion_run_id,
                  header.preparation_run_id,header.source_fingerprint,header.certification_version
                ) or exists (
                select 1
                  from public.textbook_ai_prepared_chunks chunk
                  join public.textbook_pages page on page.id = chunk.source_page_id
                 where chunk.preparation_run_id = header.preparation_run_id
                   and page.edition_id = header.edition_id and page.file_id = header.file_id
                   and page.ingestion_run_id = header.ingestion_run_id
                   and page.pdf_page_number between header.page_start and header.page_end
                   and chunk.source_page_content_hash = page.content_hash
                   and chunk.content_hash = pg_catalog.encode(extensions.digest(
                     pg_catalog.convert_to(chunk.content, 'utf8'), 'sha256'), 'hex')
                   and chunk.retrieval_eligible and chunk.duplicate_of_chunk_index is null
                   and not exists (
                     select 1 from unnest(chunk.quality_reasons) reason
                      where reason not in ('formula_source_unreviewed','visual_source_unreviewed',
                        'soft_hyphen_removed','invisible_characters_removed','control_characters_removed')
                   )
                )
              ) as "trustedText",
              exists (
                select 1
                  from public.textbook_lesson_publications publication
                  join public.textbook_editions edition on edition.id = publication.edition_id
                  join public.textbook_lessons lesson on lesson.id = publication.lesson_id
                    and lesson.edition_id = publication.edition_id
                  join public.textbook_files file on file.id = publication.file_id
                    and file.edition_id = publication.edition_id
                  join public.textbook_ingestion_runs ingestion on ingestion.id = publication.ingestion_run_id
                    and ingestion.file_id = publication.file_id
                 where publication.lesson_id = header.lesson_id
                   and publication.edition_id = header.edition_id
                   and publication.status = 'published'
                   and publication.lesson_title = lesson.lesson_title
                   and publication.page_start = lesson.page_start
                   and publication.page_end = lesson.page_end
                   and publication.source_fingerprint = pg_catalog.encode(extensions.digest(
                     pg_catalog.convert_to(file.sha256 || '|' || ingestion.approved_source_hash || '|'
                       || lesson.id::text || '|' || lesson.page_start::text || '|'
                       || lesson.page_end::text || '|' || publication.lesson_scope_review_hash,
                       'utf8'), 'sha256'), 'hex')
                   and edition.active_ingestion_run_id = publication.ingestion_run_id
                   and file.current_ingestion_run_id = publication.ingestion_run_id
              ) as "currentHuman"
         from public.textbook_system_certification_jobs job
         join public.textbook_system_lesson_certifications header on header.id = job.certification_id
        where job.id = any($1::uuid[])
        order by job.id`,
      [args.jobIds, editionIds],
    );
        if (preflight.rows.length !== args.jobIds.length
          || preflight.rows.some((row) => !isOneShotLifecycleRunnable({
            status: row.status,
            due: row.runnableLifecycle,
          }) || row.headerStatus !== "draft"
            || !row.currentSource || !row.preexistingClassification || !row.trustedText || row.currentHuman)) {
          throw new Error("one_shot_job_scope_preflight_failed");
        }
        const humanBefore = await contentFreeStateHash(client, "textbook_lesson_publications");
        const classificationsBefore = await contentFreeStateHash(client, "textbook_system_source_classifications");
        return {
          state: { auditFingerprint, humanBefore, classificationsBefore },
          close: async () => { await client.end(); },
        };
      } catch (error) {
        await client.end();
        throw error;
      }
    },
    work: async () => {
      const reasonCounts: Record<string, number> = {};
      let dispatched = 0;
      let certified = 0;
      let skipped = 0;
      let stoppedEarly = false;
      for (const jobId of args.jobIds) {
        let dispatchJob: SystemCertificationDispatchJob | undefined;
        const reconciliation = await reconcileSystemCertificationJobs({
          connectionPool: createVerifiedRemotePostgresPool(connectionConfig, target),
          jobIds: [jobId],
          limit: 1,
          dispatch: async (job) => { dispatchJob = job; },
        });
        if (reconciliation.claimed !== 1 || reconciliation.dispatched !== 1
          || reconciliation.failed !== 0 || reconciliation.recovered !== 0
          || reconciliation.terminalized !== 0 || !dispatchJob) {
          reasonCounts.one_shot_reconcile_anomaly = 1;
          stoppedEarly = true;
          break;
        }
        dispatched += 1;
        try {
          const result = await runCertifyTextbookLesson(dispatchJob.payload, {
            connectionConfig,
            verifySession: async (client) => verifyRemotePostgresSession(client, target),
          });
          if (result.status === "certified") certified += 1;
          else skipped += 1;
        } catch (error) {
          const reason = stableReason(error);
          reasonCounts[reason] = (reasonCounts[reason] ?? 0) + 1;
          stoppedEarly = true;
          break;
        }
      }
      return { reasonCounts, dispatched, certified, skipped, stoppedEarly };
    },
    readback: async (preflight, work) => {
      const client = await connectVerifiedRemotePostgresClient(connectionConfig, target);
      try {
        const readback = await client.query<{
      jobStatus: string;
      headerStatus: string;
      count: number;
    }>(
      `select job.status as "jobStatus", header.status as "headerStatus", count(*)::int as count
         from public.textbook_system_certification_jobs job
         join public.textbook_system_lesson_certifications header on header.id = job.certification_id
        where job.id = any($1::uuid[])
        group by job.status, header.status
        order by job.status, header.status`,
      [args.jobIds],
    );
        const evidence = (await client.query<{
      currentCertified: number;
      invalidVerifier: number;
      invalidHash: number;
      pages: number;
      chunks: number;
      assets: number;
    }>(
      `with selected as (
         select header.*
           from public.textbook_system_certification_jobs job
           join public.textbook_system_lesson_certifications header on header.id = job.certification_id
          where job.id = any($1::uuid[])
       )
       select
         count(*) filter (where header.status = 'certified'
           and private.textbook_system_certification_source_is_current(
             header.edition_id, header.lesson_id, header.file_id, header.ingestion_run_id,
             header.preparation_run_id, header.source_fingerprint, header.certification_version
           ))::int as "currentCertified",
         count(*) filter (where header.status = 'certified'
           and not public.verify_textbook_system_grounding_package(header.id))::int as "invalidVerifier",
         count(*) filter (where header.status = 'certified'
           and header.certification_hash !~ '^[a-f0-9]{64}$')::int as "invalidHash",
         (select count(*)::int from public.textbook_system_certification_pages mapped
           join selected source on source.id = mapped.certification_id) as pages,
         (select count(*)::int from public.textbook_system_certification_chunks mapped
           join selected source on source.id = mapped.certification_id) as chunks,
         (select count(*)::int from public.textbook_system_certification_assets mapped
           join selected source on source.id = mapped.certification_id) as assets
       from selected header`,
      [args.jobIds],
    )).rows[0]!;
        const humanAfter = await contentFreeStateHash(client, "textbook_lesson_publications");
        const classificationsAfter = await contentFreeStateHash(client, "textbook_system_source_classifications");
        const immutableStateUnchanged = preflight.humanBefore === humanAfter
          && preflight.classificationsBefore === classificationsAfter;
        const anomalyCount = Object.values(work.reasonCounts).reduce((sum, count) => sum + count, 0)
          + evidence.invalidVerifier + evidence.invalidHash + (immutableStateUnchanged ? 0 : 1);
        return {
          result: {
            requested: args.jobIds.length,
            dispatched: work.dispatched,
            certified: work.certified,
            skipped: work.skipped,
            stoppedEarly: work.stoppedEarly,
            reasonCounts: work.reasonCounts,
            statuses: readback.rows,
            evidence,
            immutableStateUnchanged,
            auditFingerprint: preflight.auditFingerprint,
            anomalyCount,
          },
          close: async () => { await client.end(); },
        };
      } catch (error) {
        await client.end();
        throw error;
      }
    },
  });
}

async function main(): Promise<void> {
  const split = splitOperatorTargetArgs(process.argv.slice(2));
  const args = parseOneShotArgs(split.remaining);
  assertOperatorAuthorization(split.target, {
    mutates: true,
    sourceScoped: false,
    expectedAuditFingerprint: args.expectedAuditFingerprint,
  });
  if (split.target.target !== "remote") throw new Error("one_shot_remote_target_required");
  const remoteTarget = split.target;
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is required");
  const remoteDatabase = await resolveOneShotRemoteDatabase(connectionString, remoteTarget);
  let dispatched = 0;
  let certified = 0;
  let skipped = 0;
  let invalidVerifier = 0;
  let invalidHash = 0;
  let immutableStateUnchanged = true;
  const result = await runOneShotSequence(args, (single) => (
    runOneShot(single, { connectionConfig: remoteDatabase.connectionConfig, target: remoteTarget })
  ),
    (sequence, one) => {
      dispatched += Number(one.dispatched ?? 0);
      certified += Number(one.certified ?? 0);
      skipped += Number(one.skipped ?? 0);
      const evidence = one.evidence as { invalidVerifier?: unknown; invalidHash?: unknown } | undefined;
      invalidVerifier += Number(evidence?.invalidVerifier ?? 0);
      invalidHash += Number(evidence?.invalidHash ?? 0);
      immutableStateUnchanged &&= one.immutableStateUnchanged === true;
      console.log(JSON.stringify({
        command: "one_shot_job",
        sequence,
        ...one,
        targetIdentityVerified: true,
      }));
    });
  console.log(JSON.stringify({
    command: "one_shot_sequence",
    ...result,
    dispatched,
    certified,
    skipped,
    invalidVerifier,
    invalidHash,
    immutableStateUnchanged,
    targetIdentityVerified: true,
  }));
  if (result.anomalyCount !== 0 || result.stoppedEarly) {
    process.exitCode = 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  void main().catch((error) => {
    console.error(contentFreeOperatorError(error, "certify_sgk_one_shot_failed"));
    process.exitCode = 1;
  });
}
