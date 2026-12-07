import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

const repositoryRoot = resolve(import.meta.dirname, "../../..");
const fromRoot = (path: string) => resolve(repositoryRoot, path);

const retiredFiles = [
  "apps/web/app/(app)/admin/sgk-review/page.tsx",
  "apps/web/app/api/admin/textbooks/lesson-scopes/batch/route.ts",
  "apps/web/app/api/admin/textbooks/editions/route.ts",
  "apps/web/app/api/admin/textbooks/editions/[id]/source/route.ts",
  "apps/web/test/textbook-lesson-scope-batch-api.test.ts",
] as const;

const protectedTextbookOperationsFiles = [
  "apps/web/lib/textbooks/ai-preparation.ts",
  "apps/web/lib/textbooks/asset-review.ts",
  "apps/web/lib/textbooks/import-service.ts",
  "apps/web/lib/textbooks/job-dispatch.ts",
  "apps/web/lib/textbooks/lesson-scope-review.ts",
  "apps/web/lib/textbooks/lesson-publication.ts",
  "apps/web/lib/textbooks/physical-lesson-page-map.ts",
  "apps/web/lib/textbooks/platform-auth.ts",
  "apps/web/lib/textbooks/postgres.ts",
  "apps/web/lib/textbooks/structure-review.ts",
  "apps/web/app/api/admin/textbooks/ai-preparation/route.ts",
  "apps/web/app/api/admin/textbooks/editions/[id]/asset-reviews/route.ts",
  "apps/web/app/api/admin/textbooks/editions/[id]/lesson-scopes/route.ts",
  "apps/web/app/api/admin/textbooks/editions/[id]/lessons/[lessonId]/publication/route.ts",
  "apps/web/app/api/admin/textbooks/editions/[id]/publication/route.ts",
  "apps/web/app/api/admin/textbooks/editions/[id]/review/route.ts",
  "apps/web/app/api/admin/textbooks/editions/[id]/structure/route.ts",
  "apps/web/app/api/admin/textbooks/imports/[fileId]/complete/route.ts",
  "apps/web/app/api/admin/textbooks/imports/[fileId]/reservation/route.ts",
  "apps/web/app/api/admin/textbooks/imports/[fileId]/upload-token/route.ts",
  "apps/web/app/api/admin/textbooks/imports/batch/route.ts",
  "apps/web/app/api/admin/textbooks/imports/route.ts",
  "packages/db/migrations/0044_sgk_lesson_publication.sql",
  "packages/db/migrations/0045_sgk_lesson_scope_review.sql",
  "packages/db/migrations/0046_sgk_shared_page_lesson_scopes.sql",
  "packages/db/migrations/0047_recalibrate_auto_lesson_scope_reviews.sql",
  "packages/db/migrations/0048_retire_nonunique_physical_title_scope_reviews.sql",
] as const;

const protectedCertifiedGroundingFiles = [
  "apps/web/app/api/textbooks/grounding-options/route.ts",
  "apps/web/app/api/curriculum/suggest/route.ts",
  "apps/web/lib/curriculum/suggest-grounded-outcomes.ts",
  "apps/worker/src/rag/retrieve-textbook-context.ts",
  "packages/db/src/index.ts",
  "packages/db/src/textbook-ai-preparation.ts",
  "packages/db/src/textbook-grounding-source.ts",
  "packages/db/src/textbook-grounding-repository.ts",
  "packages/db/src/textbook-job-outbox.ts",
  "packages/db/src/textbook-system-certification.ts",
  "packages/db/migrations/0058_sgk_system_certification.sql",
  "packages/db/migrations/0059_textbook_grounding_hash_verifier.sql",
  "packages/db/migrations/0060_textbook_grounding_catalog_verifiers.sql",
  "packages/db/migrations/0061_authenticated_catalog_lookup_grants.sql",
  "packages/db/migrations/0062_reference_catalog_read_only_grants.sql",
  "packages/db/migrations/0063_sgk_system_source_eligibility.sql",
] as const;

describe("manual SGK review retirement", () => {
  it("does not expose the retired page, navigation or page-only API routes", () => {
    const sidebar = readFileSync(fromRoot("apps/web/components/sidebar.tsx"), "utf8");

    expect(sidebar).not.toContain("Review SGK");
    expect(sidebar).not.toContain("/admin/sgk-review");
    expect(retiredFiles.filter((path) => existsSync(fromRoot(path)))).toEqual([]);
  });

  it("preserves every current textbook operation and certified grounding boundary", () => {
    const protectedFiles = [
      ...protectedTextbookOperationsFiles,
      ...protectedCertifiedGroundingFiles,
    ];
    const missingProtectedFiles = protectedFiles.filter((path) => !existsSync(fromRoot(path)));

    expect(protectedFiles.filter((path) => retiredFiles.includes(path as typeof retiredFiles[number]))).toEqual([]);
    expect(missingProtectedFiles).toEqual([]);
  });
});
