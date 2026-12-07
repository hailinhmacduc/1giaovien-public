import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { config } from "dotenv";

config({ path: new URL("../../../.env", import.meta.url).pathname });

import fontkit from "@pdf-lib/fontkit";
import { PDFDocument } from "pdf-lib";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { QueueEvents, type Job, type Worker } from "bullmq";
import type IORedis from "ioredis";
import { afterEach, describe, expect, it, vi } from "vitest";

import { QUEUE, createRedisConnection } from "@soanday/domain";

const routeContext = vi.hoisted(() => ({
  database: undefined as unknown,
  service: undefined as unknown,
}));

vi.mock("server-only", () => ({}));
vi.mock("../../web/lib/supabase/server.js", () => ({
  createServerSupabase: async () => routeContext.database,
}));
vi.mock("../../web/lib/supabase/service.js", () => ({
  createServiceSupabase: () => routeContext.service,
}));

import { POST as reserveImport } from "../../web/app/api/admin/textbooks/imports/route.js";
import { POST as completeImport } from "../../web/app/api/admin/textbooks/imports/[fileId]/complete/route.js";
import { closeQueues, getQueue } from "../../web/lib/queue.js";
import { reconcileTextbookOutbox } from "../../web/lib/textbooks/job-dispatch.js";
import { closeWorkerResources, createWorkers } from "../src/index.js";
import { toBullJobId } from "../src/textbook-outbox-reconciler.js";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const service = createClient(supabaseUrl, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });

type Fixture = {
  prefix: string;
  userId?: string;
  seriesSlug?: string;
  seriesId?: string;
  textbookId?: string;
  editionId?: string;
  fileId?: string;
  runId?: string;
  storagePaths: string[];
  job?: Job;
  events?: QueueEvents;
  workers: Worker[];
  workerConnection?: IORedis;
};

const fixtures: Fixture[] = [];

function redisDb15Url(): string {
  const url = new URL(process.env.REDIS_URL ?? "redis://127.0.0.1:6379/15");
  if (!["127.0.0.1", "localhost", "::1"].includes(url.hostname)) {
    throw new Error("textbook route-to-worker E2E requires local Redis");
  }
  url.pathname = "/15";
  return url.toString();
}

async function createTextLayerPdf(): Promise<Buffer> {
  const fontPath = [
    process.env.TEXTBOOK_TEST_FONT,
    "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
  ].find((candidate): candidate is string => Boolean(candidate && existsSync(candidate)));
  if (!fontPath) throw new Error("A Vietnamese TrueType test font is required");

  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const font = await pdf.embedFont(await readFile(fontPath), { subset: true });
  const page = pdf.addPage([595, 842]);
  page.drawText("CHƯƠNG 1. CÔNG NGHỆ VÀ ĐỜI SỐNG", { x: 48, y: 760, size: 24, font });
  page.drawText("Bài 1: An toàn trong môi trường số", { x: 48, y: 710, size: 20, font });
  page.drawText("Học sinh nhận biết thiết bị số, trao đổi thông tin và sử dụng máy tính an toàn trong lớp học.", { x: 48, y: 660, size: 11, font });
  page.drawText("Em bảo vệ thông tin cá nhân, tôn trọng bạn bè và sử dụng thiết bị đúng mục đích học tập.", { x: 48, y: 630, size: 11, font });
  return Buffer.from(await pdf.save());
}

async function makeContentAdmin(fixture: Fixture): Promise<SupabaseClient> {
  const suffix = crypto.randomUUID();
  const created = await service.auth.admin.createUser({
    email: `textbook-route-worker-${suffix}@t.test`,
    password: "Passw0rd!",
    email_confirm: true,
  });
  if (created.error || !created.data.user) throw created.error ?? new Error("user creation failed");
  fixture.userId = created.data.user.id;
  const role = await service.from("platform_user_roles").insert({ user_id: fixture.userId, role: "content_admin" });
  if (role.error) throw role.error;
  const actor = createClient(supabaseUrl, anonKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const signedIn = await actor.auth.signInWithPassword({ email: created.data.user.email!, password: "Passw0rd!" });
  if (signedIn.error) throw signedIn.error;
  return actor;
}

async function cleanupFixture(fixture: Fixture): Promise<void> {
  await fixture.events?.close().catch(() => undefined);
  fixture.events = undefined;
  if (fixture.workers.length > 0 && fixture.workerConnection) {
    await closeWorkerResources(fixture.workers, fixture.workerConnection).catch(() => undefined);
    fixture.workers = [];
    fixture.workerConnection = undefined;
  }
  await fixture.job?.remove().catch(() => undefined);
  await closeQueues().catch(() => undefined);

  if (fixture.runId) {
    const pages = await service.from("textbook_pages").select("rendered_image_path").eq("ingestion_run_id", fixture.runId);
    fixture.storagePaths.push(...(pages.data ?? []).flatMap((row) => row.rendered_image_path ? [row.rendered_image_path as string] : []));
  }
  if (fixture.storagePaths.length > 0) {
    await service.storage.from("textbooks").remove([...new Set(fixture.storagePaths)]);
  }
  if (fixture.runId) {
    await service.from("textbook_ingestion_runs").delete().eq("id", fixture.runId);
  }
  if (fixture.fileId) await service.from("textbook_files").delete().eq("id", fixture.fileId);
  if (fixture.editionId) await service.from("textbook_editions").delete().eq("id", fixture.editionId);
  if (fixture.textbookId) await service.from("textbooks").delete().eq("id", fixture.textbookId);
  if (fixture.seriesId) await service.from("textbook_series").delete().eq("id", fixture.seriesId);
  if (fixture.userId) {
    await service.from("platform_user_roles").delete().eq("user_id", fixture.userId);
    await service.auth.admin.deleteUser(fixture.userId);
  }

  const redis = createRedisConnection(redisDb15Url());
  try {
    const keys = await redis.keys(`${fixture.prefix}:*`);
    if (keys.length > 0) await redis.unlink(...keys);
    expect(await redis.keys(`${fixture.prefix}:*`)).toEqual([]);
  } finally {
    await redis.quit();
  }
}

afterEach(async () => {
  for (const fixture of fixtures.splice(0)) await cleanupFixture(fixture);
});

describe("textbook import route-to-worker handoff", () => {
  it("reserves, signed-uploads, completes, and reaches review through a real BullMQ Worker", async () => {
    const fixture: Fixture = {
      prefix: `textbook-plan-a-e2e:${crypto.randomUUID()}`,
      storagePaths: [],
      workers: [],
    };
    fixtures.push(fixture);
    process.env.BULLMQ_PREFIX = fixture.prefix;
    process.env.REDIS_URL = redisDb15Url();
    routeContext.database = await makeContentAdmin(fixture);
    routeContext.service = service;

    const pdf = await createTextLayerPdf();
    const suffix = crypto.randomUUID();
    fixture.seriesSlug = `route-worker-${suffix}`;
    const reservationResponse = await reserveImport(new Request("http://localhost/api/admin/textbooks/imports", {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": `route-worker-${suffix}` },
      body: JSON.stringify({
        manifest: {
          schemaVersion: "textbook-import-v1",
          seriesSlug: fixture.seriesSlug,
          seriesNameVi: "Bộ sách E2E",
          publisherName: "NXB Giáo dục Việt Nam",
          gradeId: 3,
          subjectSlug: "toan",
          title: "Toán 3",
          volume: null,
          editionLabel: "Bản E2E",
          publicationYear: 2026,
          rightsStatus: "licensed",
        },
        originalFilename: "toan-3-e2e.pdf",
        sizeBytes: pdf.byteLength,
        sha256: createHash("sha256").update(pdf).digest("hex"),
      }),
    }));
    expect(reservationResponse.status).toBe(201);
    const reservation = await reservationResponse.json() as {
      editionId: string;
      fileId: string;
      storagePath: string;
      uploadToken: string;
    };
    fixture.editionId = reservation.editionId;
    fixture.fileId = reservation.fileId;
    fixture.storagePaths.push(reservation.storagePath);

    const uploaded = await service.storage.from("textbooks").uploadToSignedUrl(
      reservation.storagePath,
      reservation.uploadToken,
      pdf,
      { contentType: "application/pdf" },
    );
    expect(uploaded.error).toBeNull();

    const completeResponse = await completeImport(
      new Request(`http://localhost/api/admin/textbooks/imports/${reservation.fileId}/complete`, { method: "POST" }),
      { params: Promise.resolve({ fileId: reservation.fileId }) },
    );
    expect(completeResponse.status).toBe(202);
    const completion = await completeResponse.json() as { ingestionRunId: string };
    fixture.runId = completion.ingestionRunId;

    const series = await service.from("textbook_series").select("id").eq("slug", fixture.seriesSlug).single();
    const textbook = await service.from("textbooks").select("id").eq("series_id", series.data!.id).single();
    fixture.seriesId = series.data!.id;
    fixture.textbookId = textbook.data!.id;

    fixture.events = new QueueEvents(QUEUE.textbookIngest, {
      connection: createRedisConnection(redisDb15Url()),
      prefix: fixture.prefix,
    });
    fixture.workerConnection = createRedisConnection(redisDb15Url());
    fixture.workers = createWorkers(fixture.workerConnection, { prefix: fixture.prefix });
    await Promise.all([...fixture.workers.map((worker) => worker.waitUntilReady()), fixture.events.waitUntilReady()]);
    await reconcileTextbookOutbox();

    const jobId = `ingest:${reservation.fileId}:textbook-ingest-v1`;
    const job = await getQueue(QUEUE.textbookIngest).getJob(toBullJobId(jobId));
    expect(job).toBeDefined();
    fixture.job = job;
    // The production Worker intentionally does not expose the handler result
    // through Redis; durable PostgreSQL state below is the handoff contract.
    await expect(job!.waitUntilFinished(fixture.events, 60_000)).resolves.toBeNull();

    const run = await service
      .from("textbook_ingestion_runs")
      .select("status, stage, error_code, lease_token, lease_expires_at")
      .eq("id", completion.ingestionRunId)
      .single();
    const file = await service
      .from("textbook_files")
      .select("extraction_status, page_count, current_ingestion_run_id")
      .eq("id", reservation.fileId)
      .single();
    const pages = await service
      .from("textbook_pages")
      .select("pdf_page_number, normalized_text")
      .eq("ingestion_run_id", completion.ingestionRunId);
    const units = await service
      .from("textbook_units")
      .select("review_status")
      .eq("ingestion_run_id", completion.ingestionRunId);

    expect(run.data).toEqual({ status: "review", stage: "structure_review", error_code: null, lease_token: null, lease_expires_at: null });
    expect(file.data).toEqual({ extraction_status: "ready", page_count: 1, current_ingestion_run_id: completion.ingestionRunId });
    expect(pages.data).toEqual([expect.objectContaining({ pdf_page_number: 1, normalized_text: expect.stringContaining("An toàn") })]);
    expect(units.data?.length).toBeGreaterThan(0);
    expect(units.data?.every((unit) => unit.review_status === "machine")).toBe(true);
  }, 90_000);
});
