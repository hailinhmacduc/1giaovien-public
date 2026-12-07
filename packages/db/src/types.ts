// Hand-authored row types mirroring the columns defined in
// migrations/0001_core.sql. Keep these in sync with the SQL schema.

export type OrgRole = "owner" | "admin" | "teacher" | "reviewer";
export type EducationLevelCode = "primary" | "lower_secondary" | "upper_secondary";
export type LessonStatus = "draft" | "generating" | "ready" | "failed";
export type RunType = "lesson_generate" | "quality_check" | "derivative" | "block_patch";
export type SourceDocumentStatus = "pending" | "processing" | "ready" | "failed";
export type DerivativeKind = "slide" | "quiz" | "worksheet";
export type DerivativeStatus = "queued" | "processing" | "ready" | "failed";
export type WorksheetSourceType = "LESSON_PLAN" | "TEXTBOOK" | "MATERIAL" | "FREE_TEXT";
export type WorksheetType =
  | "WARM_UP"
  | "DISCOVERY"
  | "PRACTICE"
  | "GROUP_ACTIVITY"
  | "EXIT_TICKET"
  | "HOMEWORK";
export type WorksheetStatus = "DRAFT" | "PLANNING" | "BLUEPRINT_READY" | "GENERATING" | "EDITING" | "FAILED";
export type WorksheetRevisionOrigin = "AI" | "USER";
export type WorksheetExportView = "STUDENT" | "TEACHER";
export type WorksheetExportStatus = "QUEUED" | "PROCESSING" | "READY" | "FAILED";
export type AccountSubscriptionPlan = "free" | "lite" | "medium" | "pro" | "max";
export type AccountSubscriptionStatus = "active" | "paused" | "expired";
export type LessonTemplateSourceType = "OFFICIAL" | "COMMUNITY";
export type LessonTemplateStatus =
  | "DRAFT"
  | "PENDING_REVIEW"
  | "NEEDS_CHANGES"
  | "PUBLISHED"
  | "REJECTED"
  | "ARCHIVED";
export type LessonTemplateVisibility = "PRIVATE" | "PUBLIC";
export type TemplateReportStatus = "OPEN" | "RESOLVED" | "DISMISSED";
export type TemplateModerationAction = "APPROVE" | "NEEDS_CHANGES" | "REJECT" | "ARCHIVE";
export type RunStatus =
  | "queued"
  | "retrieving"
  | "planning"
  | "generating"
  | "validating"
  | "completed"
  | "failed"
  | "cancelled";

// ---- Catalog (global reference data) ----

export interface EducationLevel {
  code: EducationLevelCode;
  name_vi: string;
}

export interface Grade {
  id: number;
  education_level_code: EducationLevelCode;
  name_vi: string;
}

export interface Subject {
  id: string;
  name_vi: string;
  slug: string;
}

export interface CurriculumOutcome {
  id: string;
  grade_id: number;
  subject_id: string;
  code: string | null;
  text_vi: string;
  tags: string[];
}

// ---- Tenant tables ----

export interface Organization {
  id: string;
  name: string;
  created_at: string;
}

export interface OrganizationMemberRow {
  organization_id: string;
  user_id: string;
  role: OrgRole;
  created_at: string;
}

export interface TeacherProfileRow {
  user_id: string;
  full_name: string | null;
  username: string | null;
  school: string | null;
  levels: EducationLevelCode[];
  subjects: string[];
  onboarding_required: boolean;
  profile_completed_at: string | null;
  updated_at: string;
}

export interface TeacherPreferenceRow {
  user_id: string;
  default_grade_id: number | null;
  default_subject_id: string | null;
  default_duration_minutes: number;
  remind_lesson: boolean;
  curriculum_updates: boolean;
  material_suggestions: boolean;
  theme: "light" | "system";
  updated_at: string;
}

export interface LessonPlanRow {
  id: string;
  organization_id: string;
  owner_user_id: string;
  title: string;
  grade_id: number;
  subject_id: string;
  education_level_code: EducationLevelCode;
  duration_minutes: number;
  status: LessonStatus;
  input_config: unknown;
  working_content: unknown | null;
  working_schema_version: string | null;
  working_revision: number;
  current_version_id: string | null;
  origin_type: "LESSON_TEMPLATE" | null;
  origin_template_id: string | null;
  origin_template_revision_id: string | null;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface LessonPlanVersionRow {
  id: string;
  lesson_plan_id: string;
  version_number: number;
  content: unknown;
  source_snapshot: unknown;
  created_by_run_id: string | null;
  created_at: string;
}

export interface GenerationRunRow {
  id: string;
  organization_id: string;
  lesson_plan_id: string;
  user_id: string;
  run_type: RunType;
  status: RunStatus;
  stage: RunStatus;
  idempotency_key: string;
  error_code: string | null;
  created_at: string;
  updated_at: string;
}

export interface QualityCheckRow {
  id: string;
  lesson_plan_version_id: string;
  score: number;
  breakdown: unknown;
  created_at: string;
}

export interface QualityIssueRow {
  id: string;
  quality_check_id: string;
  rule_key: string;
  severity: string;
  target_path: string;
  message_vi: string;
  rationale_vi: string;
  suggested_action: string | null;
  dismissed_at: string | null;
}

export interface ArtifactRow {
  id: string;
  organization_id: string;
  lesson_plan_version_id: string;
  type: string;
  storage_path: string | null;
  status: string;
  created_at: string;
}

export interface AiUsageEventRow {
  id: string;
  organization_id: string;
  user_id: string;
  generation_run_id: string | null;
  model_alias: string;
  provider: string;
  latency_ms: number | null;
  input_tokens: number | null;
  output_tokens: number | null;
  cost_estimate: number | null;
  success: boolean;
  error_class: string | null;
  created_at: string;
}

export interface LessonTemplateRow {
  id: string;
  organization_id: string;
  owner_user_id: string;
  name: string;
  description: string;
  grade_id: number;
  subject_id: string;
  education_level_code: EducationLevelCode;
  duration_minutes: number;
  input_config: unknown;
  content: unknown | null;
  created_at: string;
  updated_at: string;
  title?: string;
  source_type?: LessonTemplateSourceType;
  education_level?: "PRIMARY" | "LOWER_SECONDARY" | "UPPER_SECONDARY";
  slug?: string | null;
  summary?: string | null;
  topic?: string | null;
  curriculum_version?: string | null;
  textbook_series?: string | null;
  status?: LessonTemplateStatus;
  visibility?: LessonTemplateVisibility;
  current_published_revision_id?: string | null;
  latest_draft_revision_id?: string | null;
  has_slide?: boolean;
  quality_score?: number | null;
  published_at?: string | null;
  search_text?: string;
}

export interface LessonTemplateRevisionRow {
  id: string;
  template_id: string;
  revision_no: number;
  structured_content: unknown;
  source_snapshot: unknown;
  source_file_path: string | null;
  attachments: unknown;
  status: LessonTemplateStatus;
  ai_precheck: unknown | null;
  moderation_summary: unknown | null;
  created_by: string;
  created_at: string;
  submitted_at: string | null;
  published_at: string | null;
}

export interface TemplateUseEventRow {
  id: string;
  template_id: string;
  revision_id: string;
  user_id: string;
  cloned_lesson_plan_id: string;
  idempotency_key: string;
  created_at: string;
}

export interface TemplateSaveRow {
  user_id: string;
  template_id: string;
  created_at: string;
}

export interface TemplateReportRow {
  id: string;
  template_id: string;
  revision_id: string | null;
  reporter_id: string;
  reason: "copyright" | "privacy" | "quality" | "incorrect_metadata" | "other";
  details: string;
  status: TemplateReportStatus;
  created_at: string;
  resolved_at: string | null;
  resolved_by: string | null;
}

export interface TemplateModerationEventRow {
  id: string;
  template_id: string;
  revision_id: string;
  moderator_id: string;
  action: TemplateModerationAction;
  reason_code: string | null;
  note: string | null;
  from_status: LessonTemplateStatus;
  to_status: LessonTemplateStatus;
  created_at: string;
}

export interface ContributorStatsRow {
  user_id: string;
  approved_count: number;
  unique_use_count: number;
  save_count: number;
  helpful_count: number;
  confirmed_report_count: number;
  contribution_score: number;
  badge_level: string;
  updated_at: string;
}

export interface GradeSubjectCatalogRow {
  grade_id: number;
  subject_id: string;
  education_level: "PRIMARY" | "LOWER_SECONDARY" | "UPPER_SECONDARY";
  curriculum_version: string;
  textbook_series: string | null;
  active: boolean;
  created_at: string;
  updated_at: string;
}

export interface UseLessonTemplateRpcResult {
  lesson_plan_id: string;
  template_id: string;
  revision_id: string;
  event_id: string;
  replayed: boolean;
}

export interface SourceDocumentRow {
  id: string;
  organization_id: string;
  uploaded_by_user_id: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  storage_path: string;
  status: SourceDocumentStatus;
  grade_id: number | null;
  subject_id: string | null;
  extracted_text: string | null;
  error_code: string | null;
  upload_idempotency_key: string | null;
  upload_content_sha256: string | null;
  upload_attempt_token: string | null;
  upload_attempt_started_at: string | null;
  processing_started_at: string | null;
  processing_lease_token: string | null;
  processing_lease_expires_at: string | null;
  processing_recovery_at: string | null;
  processing_recovery_generation: number;
  processing_attempt_count: number;
  created_at: string;
  updated_at: string;
}

export interface SourceChunkRow {
  id: string;
  source_document_id: string;
  chunk_index: number;
  text: string;
  page_start: number | null;
  page_end: number | null;
  created_at: string;
}

export interface DerivativeOutputRow {
  id: string;
  organization_id: string;
  lesson_plan_version_id: string;
  created_by_user_id: string;
  kind: DerivativeKind;
  status: DerivativeStatus;
  config: unknown;
  config_hash: string;
  content: unknown | null;
  answer_key: unknown | null;
  storage_path: string | null;
  pptx_stale: boolean;
  error_code: string | null;
  created_at: string;
  updated_at: string;
}

export interface WorksheetRow {
  id: string;
  organization_id: string;
  created_by_user_id: string;
  lesson_plan_version_id: string | null;
  title: string;
  source_type: WorksheetSourceType;
  source_snapshot: unknown;
  worksheet_type: WorksheetType;
  status: WorksheetStatus;
  settings: unknown;
  current_revision_id: string | null;
  last_error_code: string | null;
  created_at: string;
  updated_at: string;
}

export interface WorksheetRevisionRow {
  id: string;
  worksheet_id: string;
  revision_no: number;
  blueprint: unknown | null;
  document: unknown | null;
  origin: WorksheetRevisionOrigin;
  parent_revision_id: string | null;
  created_by_user_id: string;
  created_at: string;
  updated_at: string;
}

export interface WorksheetExportRow {
  id: string;
  worksheet_id: string;
  revision_id: string;
  view: WorksheetExportView;
  status: WorksheetExportStatus;
  storage_path: string | null;
  error_code: string | null;
  created_at: string;
  updated_at: string;
}

// ---- Platform textbook catalog and ingestion ----

export type PlatformRole = "content_admin" | "content_reviewer";
export type TextbookContentStatus = "draft" | "processing" | "review" | "published" | "retired" | "failed";
export type TextbookRightsStatus = "unverified" | "licensed" | "restricted" | "expired";
export type TextbookIngestionStatus = "queued" | "processing" | "review" | "completed" | "failed" | "cancelled";
export type TextbookUnitType = "part" | "chapter" | "topic" | "lesson" | "section" | "appendix";
export type TextbookReviewStatus = "machine" | "reviewed" | "published" | "rejected";

export interface PlatformUserRoleRow {
  user_id: string;
  role: PlatformRole;
  created_at: string;
}

export interface TextbookSeriesRow {
  id: string;
  slug: string;
  name_vi: string;
  publisher_name: string | null;
  description: string;
  status: "active" | "retired";
  created_at: string;
  updated_at: string;
}

export interface TextbookRow {
  id: string;
  series_id: string;
  education_level_code: EducationLevelCode;
  grade_id: number;
  subject_id: string;
  title: string;
  normalized_title: string;
  volume: string | null;
  language_code: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface TextbookCatalogSubjectAssignmentRow {
  textbook_id: string;
  source_subject_id: string;
  canonical_subject_id: string;
  evidence_kind: "source_filename" | "lesson_catalog" | "source_and_catalog";
  evidence_hash: string;
  created_at: string;
}

export interface TextbookEditionRow {
  id: string;
  textbook_id: string;
  edition_label: string;
  publication_year: number | null;
  school_year_from: number | null;
  school_year_to: number | null;
  isbn: string | null;
  publisher_name: string | null;
  rights_status: TextbookRightsStatus;
  rights_note: string;
  content_status: TextbookContentStatus;
  active_ingestion_run_id: string | null;
  published_at: string | null;
  retired_at: string | null;
  created_by_user_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface TextbookLessonRow {
  id: string;
  edition_id: string;
  chapter_title: string | null;
  lesson_code: string | null;
  lesson_title: string;
  page_start: number | null;
  page_end: number | null;
  sort_order: number;
  source: "ai_toc" | "manual";
  created_at: string;
}

/** Immutable human confirmation of a catalog lesson's exact SGK PDF range. */
export interface TextbookLessonScopeReviewRow {
  id: string;
  edition_id: string;
  lesson_id: string;
  file_id: string;
  ingestion_run_id: string;
  lesson_title: string;
  chapter_title: string | null;
  lesson_code: string | null;
  page_start: number;
  page_end: number;
  reviewed_by_user_id: string;
  reviewed_at: string;
  review_hash: string;
  created_at: string;
}

export type TextbookLessonPublicationStatus = "draft" | "published";

/**
 * Immutable, review-gated SGK package for one lesson and one approved
 * ingestion run. Only rows with status `published` may ground generation.
 */
export interface TextbookLessonPublicationRow {
  id: string;
  edition_id: string;
  lesson_id: string;
  file_id: string;
  ingestion_run_id: string;
  publisher_user_id: string;
  lesson_title: string;
  page_start: number;
  page_end: number;
  source_fingerprint: string;
  lesson_scope_review_hash: string | null;
  status: TextbookLessonPublicationStatus;
  publication_hash: string | null;
  published_at: string | null;
  created_at: string;
}

export interface TextbookLessonPublicationPageRow {
  publication_id: string;
  page_id: string;
  page_content_hash: string;
  rendered_image_sha256: string | null;
  page_review_hash: string;
}

export interface TextbookLessonPublicationChunkRow {
  publication_id: string;
  chunk_id: string;
  source_page_id: string;
  chunk_content_hash: string;
}

export interface TextbookFileRow {
  id: string;
  edition_id: string;
  storage_path: string;
  original_filename: string;
  mime_type: string;
  size_bytes: number;
  sha256: string;
  page_count: number | null;
  has_text_layer: boolean | null;
  extraction_status: "pending" | "extracting" | "ocr" | "structuring" | "ready" | "failed";
  extraction_version: string;
  current_ingestion_run_id: string | null;
  error_code: string | null;
  reservation_key: string;
  reservation_fingerprint: string;
  reservation_actor_user_id: string | null;
  reservation_expires_at: string;
  upload_token_issued_at: string | null;
  upload_token_expires_at: string | null;
  upload_token_issue_count: number;
  upload_state: "adoption_required" | "reserved" | "uploaded" | "abandoned";
  uploaded_at: string | null;
  abandoned_at: string | null;
  adopted_at: string | null;
  adopted_by_user_id: string | null;
  abandoned_by_user_id: string | null;
  abandonment_reason: string | null;
  created_at: string;
  updated_at: string;
}

export interface TextbookIngestionRunRow {
  id: string;
  file_id: string;
  pipeline_version: string;
  status: TextbookIngestionStatus;
  stage: string;
  job_id: string;
  metrics: unknown;
  error_code: string | null;
  started_at: string | null;
  completed_at: string | null;
  attempt_count: number;
  ingest_attempt_count: number;
  chunk_attempt_count: number;
  lease_token: string | null;
  lease_expires_at: string | null;
  heartbeat_at: string | null;
  structure_revision: number;
  structure_hash: string | null;
  approved_structure_revision: number | null;
  approved_structure_hash: string | null;
  approved_source_hash: string | null;
  approved_by_user_id: string | null;
  approved_at: string | null;
  created_at: string;
}

export interface TextbookJobOutboxRow {
  id: string;
  ingestion_run_id: string;
  job_kind: "ingest" | "chunk";
  job_id: string;
  payload: unknown;
  work_key: string;
  status: "pending" | "dispatching" | "dispatched" | "failed" | "cancelled";
  dispatch_attempts: number;
  next_attempt_at: string;
  lock_token: string | null;
  locked_until: string | null;
  last_error_code: string | null;
  dispatched_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface TextbookPageRow {
  id: string;
  edition_id: string;
  file_id: string;
  ingestion_run_id: string;
  pdf_page_number: number;
  printed_page_label: string | null;
  raw_text: string;
  normalized_text: string;
  layout: unknown;
  ocr_used: boolean;
  ocr_confidence: number | null;
  rendered_image_path: string | null;
  rendered_image_size_bytes: number | null;
  rendered_image_sha256: string | null;
  content_hash: string;
}

export interface TextbookStorageObjectRow {
  bucket_id: "textbooks";
  object_name: string;
  owner_kind: "file" | "page" | "asset";
  owner_id: string;
  edition_id: string;
  ingestion_run_id: string | null;
  mime_type: "application/pdf" | "image/png";
  size_bytes: number | null;
  content_sha256: string | null;
  state: "pending" | "bound" | "abandoned";
  pending_expires_at: string | null;
  bound_at: string | null;
  abandoned_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface TextbookChunkBuildRow {
  ingestion_run_id: string;
  chunking_version: string;
  status: "queued" | "processing" | "completed" | "failed" | "cancelled";
  attempt_count: number;
  lease_token: string | null;
  lease_expires_at: string | null;
  heartbeat_at: string | null;
  error_code: string | null;
  chunk_count: number | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface TextbookAssetRow {
  id: string;
  page_id: string;
  asset_type: "image" | "table" | "diagram" | "formula" | "callout";
  label: string | null;
  caption_text: string | null;
  extracted_text: string | null;
  bbox: unknown;
  storage_path: string | null;
  storage_size_bytes: number | null;
  content_hash: string;
  review_status: "unreviewed" | "reviewed" | "rejected";
  reviewed_page_content_hash: string | null;
  reviewed_by_user_id: string | null;
  reviewed_at: string | null;
  review_hash: string | null;
}

/** Immutable reviewer attestation that covers every asset on one SGK page. */
export interface TextbookPageAssetReviewRow {
  page_id: string;
  reviewed_page_content_hash: string;
  reviewed_rendered_image_sha256: string | null;
  reviewed_asset_count: number;
  reviewed_by_user_id: string;
  reviewed_at: string;
  review_hash: string;
}

export interface TextbookUnitRow {
  id: string;
  edition_id: string;
  ingestion_run_id: string | null;
  parent_id: string | null;
  unit_type: TextbookUnitType;
  code: string | null;
  title: string;
  description: string;
  page_start: number;
  page_end: number;
  path: string;
  depth: number;
  sort_order: number;
  review_status: Exclude<TextbookReviewStatus, "rejected">;
  provenance: unknown;
  confidence: "high" | "medium" | "low" | "unknown";
  ambiguity: boolean;
  content_hash: string;
}

export interface TextbookOutcomeLinkRow {
  unit_id: string;
  outcome_id: string;
  relation: "primary" | "supports" | "extends";
  review_status: "machine" | "reviewed";
}

export interface TextbookChunkRow {
  id: string;
  edition_id: string;
  unit_id: string;
  ingestion_run_id: string;
  chunk_index: number;
  page_start: number;
  page_end: number;
  heading_path: string[];
  content: string;
  normalized_content: string;
  token_count: number;
  content_kind: "exposition" | "example" | "exercise" | "instruction" | "summary" | "definition" | "formula" | "assessment" | "other";
  content_hash: string;
  chunking_version: string;
  structure_revision: number;
  structure_hash: string;
  source_hash: string;
  section_ids: string[];
  source_provenance: unknown;
  search_vector: string;
  published: boolean;
  created_at: string;
}

// ---------------------------------------------------------------------------
// Sổ chủ nhiệm (homeroom module) — mirrors migrations/0031_homeroom_core.sql.
// ---------------------------------------------------------------------------

export type HomeroomClassStatus = "draft" | "active" | "archived";
export type HomeroomEducationLevel = "PRIMARY" | "LOWER_SECONDARY" | "UPPER_SECONDARY";
export type HomeroomAssessmentMode = "PRIMARY_REMARK_LEVEL" | "NUMERIC" | "REMARK_ONLY";
export type HomeroomGradebookEngine = "PRIMARY_REMARK_LEVEL" | "SECONDARY_NUMERIC" | "SECONDARY_REMARK_ONLY";
export type HomeroomStudentStatus = "active" | "transferred" | "reserved" | "archived";
export type HomeroomMembershipStatus = "active" | "left" | "archived";
export type HomeroomAttendanceStatus =
  | "present"
  | "excused_absent"
  | "unexcused_absent"
  | "late"
  | "early_leave";
export type HomeroomSessionStatus = "open" | "saved" | "locked";
export type HomeroomLeaveStatus = "pending" | "approved" | "rejected" | "cancelled";
export type HomeroomCompetitionScope = "student" | "group" | "both";
export type HomeroomEventScope = "student" | "group" | "class";
export type HomeroomAlertStatus =
  | "detected"
  | "monitoring"
  | "intervening"
  | "improving"
  | "resolved";
export type HomeroomAssignmentStatus = "draft" | "assigned" | "closed";
export type HomeroomSubmissionStatus =
  | "assigned"
  | "submitted"
  | "late"
  | "missing"
  | "grading"
  | "graded"
  | "returned";
export type HomeroomMeetingStatus = "draft" | "approved" | "published";
export type HomeroomNotificationStatus = "draft" | "queued" | "sent" | "failed" | "unsupported";
export type HomeroomReportStatus = "generating" | "ready" | "failed";
export type StoreItemType = "MINI_APP" | "TEMPLATE" | "RESOURCE" | "SERVICE";
export type StoreAccessType = "FREE" | "PRO_INCLUDED" | "PAID_FUTURE" | "CONTACT";
export type StoreLifecycleState = "DRAFT" | "PUBLISHED" | "HIDDEN" | "ARCHIVED";
export type StoreVersionStatus = "DRAFT" | "PUBLISHED" | "ARCHIVED";
export type StoreEventType = "VIEW" | "DEMO_OPEN" | "DOWNLOAD" | "PREVIEW_OPEN" | "CONTACT_ZALO" | "UPGRADE_CLICK";

export interface StoreCategoryRow { id: string; key: string; name: string; description: string | null; icon_key: string; item_type: StoreItemType | null; sort_order: number; is_active: boolean; created_at: string; updated_at: string; }
export interface StoreItemRow { id: string; category_id: string; slug: string; item_type: StoreItemType; access_type: StoreAccessType; lifecycle_state: StoreLifecycleState; title: string; summary: string; description_markdown: string; badge_label: string | null; tags: string[]; education_levels: string[]; subjects: string[]; grade_levels: string[]; price_amount: number; demo_video_url: string | null; website_url: string | null; external_access_url: string | null; primary_preview_asset_id: string | null; published_at: string | null; published_by: string | null; created_by: string; updated_by: string; sort_order: number; search_vector: string; created_at: string; updated_at: string; }
export interface StoreItemVersionRow { id: string; item_id: string; version_label: string; version_number: number; status: StoreVersionStatus; release_notes: string | null; entrypoint: string | null; file_format: string | null; offline_supported: boolean | null; requires_internet: boolean; recommended_browser: string | null; compatibility: Record<string, unknown>; download_asset_id: string | null; demo_prefix: string | null; published_at: string | null; published_by: string | null; created_by: string; created_at: string; updated_at: string; }
export interface StoreAssetRow { id: string; item_id: string | null; version_id: string | null; asset_kind: "PRIMARY_PREVIEW" | "GALLERY" | "DOWNLOAD" | "DEMO_SOURCE" | "BANNER_DESKTOP" | "BANNER_MOBILE"; bucket: "store-public-previews" | "store-private-downloads" | "store-demo-bundles"; object_path: string; original_filename: string; mime_type: string; byte_size: number; sha256: string; validation_state: "STAGING" | "VALID" | "REJECTED" | "QUARANTINED"; validation_report: Record<string, unknown>; created_by: string; created_at: string; updated_at: string; }
export interface StoreItemContactRow { item_id: string; channel: "ZALO"; destination_url: string; button_label: string; price_label: string | null; turnaround_label: string | null; support_hours: string | null; phone: string | null; use_global_fallback: boolean; updated_by: string; created_at: string; updated_at: string; }
export interface StoreSettingsRow { singleton: boolean; global_zalo_url: string | null; global_zalo_label: string; support_hours: string | null; updated_by: string | null; updated_at: string; }
export interface StoreBannerRow { id: string; name: string; headline: string; subheadline: string; body: string | null; cta_label: string; cta_href: string; desktop_asset_id: string; mobile_asset_id: string | null; theme: "BLUE_GOLD"; sort_order: number; active_from: string | null; active_until: string | null; is_active: boolean; created_by: string; updated_by: string; created_at: string; updated_at: string; }
export interface StoreFeaturedCollectionRow { id: string; key: string; title: string; is_active: boolean; active_from: string | null; active_until: string | null; created_by: string; updated_by: string; created_at: string; updated_at: string; }
export interface StoreFeaturedCollectionItemRow { collection_id: string; item_id: string; position: number; created_by: string; created_at: string; }
export interface StoreEventRow { id: string; item_id: string; version_id: string | null; user_id: string | null; event_type: StoreEventType; dedupe_key: string | null; metadata: Record<string, unknown>; created_at: string; }
export interface StoreItemStatsRow { item_id: string; view_count: number; demo_open_count: number; download_count: number; preview_open_count: number; contact_zalo_count: number; upgrade_click_count: number; updated_at: string; }

export interface HomeroomClass {
  id: string;
  organization_id: string;
  name: string;
  grade_level: string | null;
  education_level: HomeroomEducationLevel;
  assessment_policy_version: string;
  school_year: string;
  room: string | null;
  homeroom_teacher_id: string;
  status: HomeroomClassStatus;
  notes: string | null;
  /** Tông màu chủ đạo (migration 0171). Luôn đi qua normalizeHomeroomAccent() trước khi dùng. */
  theme_accent: string;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
}

export interface HomeroomStudent {
  id: string;
  organization_id: string;
  student_code: string | null;
  full_name: string;
  date_of_birth: string | null;
  gender: "male" | "female" | "other" | null;
  email: string | null;
  phone: string | null;
  nickname: string | null;
  identifying_features: string | null;
  contact_address: string | null;
  photo_path: string | null;
  status: HomeroomStudentStatus;
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface HomeroomClassMembership {
  id: string;
  class_id: string;
  student_id: string;
  joined_at: string;
  left_at: string | null;
  status: HomeroomMembershipStatus;
  created_at: string;
}

export interface HomeroomGuardian {
  id: string;
  organization_id: string;
  student_id: string;
  full_name: string;
  relationship: string | null;
  phone: string | null;
  email: string | null;
  preferred_channel: string | null;
  is_primary: boolean;
  is_emergency: boolean;
  verified_at: string | null;
  address: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface HomeroomGroup {
  id: string;
  class_id: string;
  name: string;
  color_token: string | null;
  sort_order: number;
  created_at: string;
}

export interface HomeroomGroupMembership {
  id: string;
  group_id: string;
  student_id: string;
  started_at: string;
  ended_at: string | null;
  created_by: string | null;
}

export interface HomeroomRoleAssignment {
  id: string;
  class_id: string;
  student_id: string;
  role_code: string;
  started_at: string;
  ended_at: string | null;
  created_by: string | null;
  metadata: Record<string, unknown>;
}

export interface HomeroomAttendanceSession {
  id: string;
  class_id: string;
  attendance_date: string;
  session_code: string;
  status: HomeroomSessionStatus;
  saved_by: string | null;
  saved_at: string | null;
  created_at: string;
}

export interface HomeroomAttendanceRecord {
  id: string;
  session_id: string;
  student_id: string;
  status: HomeroomAttendanceStatus;
  arrival_time: string | null;
  late_minutes: number | null;
  reason: string | null;
  note: string | null;
  source: string;
  updated_by: string | null;
  updated_at: string;
}

export interface HomeroomLeaveRequest {
  id: string;
  class_id: string;
  student_id: string;
  guardian_id: string | null;
  start_at: string;
  end_at: string;
  reason: string | null;
  status: HomeroomLeaveStatus;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
}

export interface HomeroomGradebook {
  id: string;
  class_id: string;
  subject_id: string | null;
  school_year: string;
  term: string;
  scale: number;
  engine: HomeroomGradebookEngine;
  assessment_mode: HomeroomAssessmentMode;
  assessment_policy_version: string;
  annual_periods: number | null;
  created_by: string | null;
  created_at: string;
}

export interface HomeroomGradeColumn {
  id: string;
  gradebook_id: string;
  name: string;
  assessment_type: string | null;
  max_score: number;
  weight: number;
  sort_order: number;
  kind: "REGULAR" | "MIDTERM" | "FINAL" | "PRIMARY_PERIODIC_TEST";
  sequence_no: number | null;
  source_type: string | null;
  legacy_type: string | null;
  migration_status: "MIGRATED" | "REVIEW_REQUIRED" | "RESOLVED";
  due_at: string | null;
  metadata: Record<string, unknown>;
}

export interface HomeroomGradeEntry {
  id: string;
  grade_column_id: string;
  student_id: string;
  score: number | null;
  note: string | null;
  source: string;
  source_ref_id: string | null;
  overridden: boolean;
  override_reason: string | null;
  remark_result: "PASS" | "NOT_PASS" | "NOT_ASSESSED" | null;
  primary_level: "EXCELLENT_COMPLETE" | "COMPLETE" | "NOT_COMPLETE" | null;
  comment: string | null;
  updated_by: string | null;
  updated_at: string;
}

export interface HomeroomAssignment {
  id: string;
  organization_id: string;
  class_id: string;
  subject_id: string | null;
  title: string;
  description: string | null;
  assignment_type: string | null;
  max_score: number;
  grade_column_id: string | null;
  assigned_at: string | null;
  due_at: string | null;
  status: HomeroomAssignmentStatus;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface HomeroomSubmission {
  id: string;
  assignment_id: string;
  student_id: string;
  status: HomeroomSubmissionStatus;
  submitted_at: string | null;
  score: number | null;
  feedback: string | null;
  rubric_scores: Record<string, unknown>;
  ai_feedback_draft: string | null;
  graded_by: string | null;
  graded_at: string | null;
  returned_at: string | null;
  synced_to_grade: boolean;
  updated_at: string;
}

export interface HomeroomCompetitionRule {
  id: string;
  organization_id: string;
  class_id: string | null;
  name: string;
  category: string | null;
  allowed_scope: HomeroomCompetitionScope;
  default_points: number;
  min_points: number | null;
  max_points: number | null;
  enabled: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface HomeroomEvent {
  id: string;
  organization_id: string;
  class_id: string;
  category: string;
  subtype: string | null;
  target_scope: HomeroomEventScope;
  student_id: string | null;
  group_id: string | null;
  rule_id: string | null;
  severity: string | null;
  points_delta: number | null;
  description: string | null;
  occurred_at: string;
  recorded_by: string;
  source: string;
  source_ref_id: string | null;
  reversed_event_id: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface HomeroomAlertCase {
  id: string;
  organization_id: string;
  class_id: string;
  student_id: string;
  risk_score: number;
  risk_level: string;
  reasons: unknown[];
  status: HomeroomAlertStatus;
  assigned_to: string | null;
  first_detected_at: string;
  last_calculated_at: string;
  resolved_at: string | null;
  metadata: Record<string, unknown>;
}

export interface HomeroomIntervention {
  id: string;
  case_id: string;
  action_type: string;
  note: string | null;
  status_from: string | null;
  status_to: string | null;
  performed_by: string;
  performed_at: string;
  metadata: Record<string, unknown>;
}

export interface HomeroomSeatingLayout {
  id: string;
  class_id: string;
  school_year: string;
  term: string | null;
  name: string;
  is_active: boolean;
  created_by: string | null;
  created_at: string;
}

export interface HomeroomSeat {
  id: string;
  layout_id: string;
  row_no: number;
  col_no: number;
  seat_label: string | null;
  student_id: string | null;
  metadata: Record<string, unknown>;
}

export interface HomeroomWeeklyMeeting {
  id: string;
  class_id: string;
  week_start: string;
  week_end: string;
  status: HomeroomMeetingStatus;
  summary_data: Record<string, unknown>;
  agenda_content: Record<string, unknown>;
  checklist: unknown[];
  generated_by_ai: boolean;
  created_by: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface HomeroomParentNotificationLog {
  id: string;
  class_id: string;
  student_id: string | null;
  guardian_id: string | null;
  notification_type: string;
  channel: string | null;
  status: HomeroomNotificationStatus;
  content: string | null;
  provider_ref: string | null;
  created_by: string | null;
  queued_at: string | null;
  sent_at: string | null;
  failed_at: string | null;
  failure_reason: string | null;
  created_at: string;
}

export interface HomeroomReportSnapshot {
  id: string;
  class_id: string;
  report_type: string;
  period_start: string;
  period_end: string;
  snapshot_data: Record<string, unknown>;
  teacher_comment: string | null;
  status: HomeroomReportStatus;
  storage_path: string | null;
  format: string | null;
  created_by: string | null;
  created_at: string;
}

export interface HomeroomSetting {
  id: string;
  organization_id: string;
  class_id: string | null;
  key: string;
  value: unknown;
  version: number;
  updated_by: string | null;
  updated_at: string;
}

export interface HomeroomAuditLog {
  id: number;
  organization_id: string;
  class_id: string | null;
  actor_id: string | null;
  entity_type: string;
  entity_id: string;
  action: string;
  before_data: unknown;
  after_data: unknown;
  created_at: string;
}
