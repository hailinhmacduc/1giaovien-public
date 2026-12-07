// Seed / repair the "Thư viện giáo án mẫu" (lesson template library).
//
// Emits idempotent SQL on stdout; it never touches a database itself, so the
// output can be reviewed before it is applied.
//
//   node packages/db/scripts/seed-lesson-template-library.mjs > /tmp/seed.sql
//   psql "$DATABASE_URL" -f /tmp/seed.sql
//
// It does two things:
//   1. Backfills `summary` for published templates that have none (or that still
//      carry the auto-generated "Mẫu từ giáo án …" placeholder), deriving one from
//      the plan's own objectives. Without this every library card reads identically.
//   2. Upserts a curated set of OFFICIAL sample templates, keyed on fixed UUIDs so
//      re-running refreshes them instead of creating duplicates.
//
// Owner/organization default to the ones that already own the OFFICIAL sample in
// the target database; override with SEED_ORG_ID / SEED_OWNER_ID when seeding a
// fresh environment.

const ORG_ID = process.env.SEED_ORG_ID ?? "3bb994eb-5e11-4175-84a8-a63e8f43e436";
const OWNER_ID = process.env.SEED_OWNER_ID ?? "171a656a-6fdc-4bdb-976c-9d7c93064aef";

const levelForGrade = (grade) => (grade <= 5 ? "PRIMARY" : grade <= 9 ? "LOWER_SECONDARY" : "UPPER_SECONDARY");
const levelCodeForGrade = (grade) => levelForGrade(grade).toLowerCase();

function sql(value) {
  if (value === null || value === undefined) return "null";
  if (typeof value === "number") return String(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  return `'${String(value).replace(/'/g, "''")}'`;
}

function json(value) {
  return `${sql(JSON.stringify(value))}::jsonb`;
}

/** First two objectives, mirroring deriveContributionSummary() in the web app. */
function summaryFrom(objectives) {
  const joined = objectives.slice(0, 2).map((objective) => objective.text).join(" ");
  return joined.length > 300 ? `${joined.slice(0, 297).trimEnd()}…` : joined;
}

function buildLesson(spec) {
  const objectives = spec.objectives.map((objective, index) => ({
    id: `obj-${index + 1}`,
    text: objective.text,
    category: objective.category,
    sourceRefs: [],
  }));
  const activities = spec.activities.map((activity, index) => ({
    id: `act-${index + 1}`,
    title: activity.title,
    locked: false,
    durationMinutes: activity.minutes,
    teacherActions: activity.teacher,
    studentActions: activity.student,
    resources: activity.resources ?? [],
    expectedProducts: activity.products,
    assessment: { method: activity.methods ?? [], evidence: activity.products },
    objectiveIds: [],
    sourceRefs: [],
  }));
  return {
    schemaVersion: "lesson-plan-v1",
    metadata: {
      title: spec.title,
      subject: spec.subjectName,
      grade: spec.grade,
      durationMinutes: spec.minutes,
      educationLevel: levelCodeForGrade(spec.grade),
      textbookLabel: spec.textbook,
    },
    objectives,
    preparation: { teacher: spec.teacherPrep, students: spec.studentPrep },
    activities,
    assessment: {
      duringLesson: activities.flatMap((activity) => activity.expectedProducts).slice(0, 5),
      afterLesson: spec.afterLesson,
    },
    assumptions: spec.assumptions ?? [],
    citations: [],
  };
}

function emitTemplate(spec) {
  const content = buildLesson(spec);
  const summary = spec.summary ?? summaryFrom(content.objectives);
  return `
-- ${spec.title} (${spec.subjectName} · Lớp ${spec.grade})
insert into public.lesson_templates (
  id, organization_id, owner_user_id, name, title, description, summary, topic,
  grade_id, subject_id, education_level, education_level_code, duration_minutes,
  input_config, source_type, status, visibility, has_slide, published_at
) values (
  ${sql(spec.id)}, ${sql(ORG_ID)}, ${sql(OWNER_ID)}, ${sql(spec.title)}, ${sql(spec.title)},
  ${sql(summary.slice(0, 500))}, ${sql(summary)}, ${sql(spec.topic)},
  ${spec.grade}, ${sql(spec.subjectId)}, ${sql(levelForGrade(spec.grade))},
  ${sql(levelCodeForGrade(spec.grade))}::public.education_level_code, ${spec.minutes},
  ${json({ origin: "seed_official_library" })}, 'OFFICIAL', 'DRAFT', 'PRIVATE', ${sql(Boolean(spec.hasSlide))}, null
) on conflict (id) do update set
  title = excluded.title, name = excluded.name, description = excluded.description,
  summary = excluded.summary, topic = excluded.topic, grade_id = excluded.grade_id,
  subject_id = excluded.subject_id, education_level = excluded.education_level,
  education_level_code = excluded.education_level_code, duration_minutes = excluded.duration_minutes,
  has_slide = excluded.has_slide, updated_at = now();

insert into public.lesson_template_revisions (
  id, template_id, revision_no, structured_content, source_snapshot, status, created_by, submitted_at, published_at
) values (
  ${sql(spec.revisionId)}, ${sql(spec.id)}, 1, ${json(content)},
  ${json({ origin_type: "SEED", seed: "official-library-v1" })},
  'PUBLISHED', ${sql(OWNER_ID)}, now(), now()
) on conflict (id) do update set
  structured_content = excluded.structured_content, status = 'PUBLISHED', published_at = now();

-- enforce_lesson_template_state() requires PUBLISHED rows to be PUBLIC *and* already
-- point at a published revision, so publish only once the revision exists, in one statement.
update public.lesson_templates
   set current_published_revision_id = ${sql(spec.revisionId)},
       status = 'PUBLISHED', visibility = 'PUBLIC',
       published_at = coalesce(published_at, now()), updated_at = now()
 where id = ${sql(spec.id)};
`;
}

const BACKFILL_SQL = `
-- 1. Give every already-published template its own summary.
--    Cards used to share one generic sentence, so teachers could not tell them apart.
with derived as (
  select t.id,
         (select string_agg(o.txt, ' ' order by o.ord)
            from (select btrim(entry->>'text') as txt, ord
                    from jsonb_array_elements(coalesce(r.structured_content->'objectives', '[]'::jsonb))
                         with ordinality as source(entry, ord)
                   where btrim(coalesce(entry->>'text', '')) <> ''
                   order by ord
                   limit 2) o) as summary
    from public.lesson_templates t
    join public.lesson_template_revisions r on r.id = t.current_published_revision_id
)
update public.lesson_templates t
   set summary = case when length(derived.summary) > 300
                      then rtrim(left(derived.summary, 297)) || '…'
                      else derived.summary end,
       description = left(derived.summary, 500),
       updated_at = now()
  from derived
 where derived.id = t.id
   and derived.summary is not null
   and btrim(derived.summary) <> ''
   and (coalesce(btrim(t.summary), '') = '' or t.summary like 'Mẫu từ giáo án %');
`;

const { TEMPLATES } = await import("./lesson-template-library-samples.mjs");

process.stdout.write("begin;\n");
process.stdout.write(BACKFILL_SQL);
process.stdout.write("\n-- 2. Curated OFFICIAL sample templates.\n");
for (const spec of TEMPLATES) process.stdout.write(emitTemplate(spec));
process.stdout.write("\ncommit;\n");
