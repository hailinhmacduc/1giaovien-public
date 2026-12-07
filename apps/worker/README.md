# @soanday/worker

BullMQ worker that runs lesson generation (`lesson.generate`), asynchronous AI
outcome suggestions (`curriculum.suggest`), and quality checks. See
`src/jobs/generate-lesson.ts` for the orchestration (retrieve → plan → write →
validate + one repair → persist → enqueue quality).

Requires Node.js **20.9.0 or newer**. The repository and worker package both
declare this floor, and root `.npmrc` enables strict engine enforcement because
the worker's PDF renderer has that minimum runtime requirement.

`@supabase/supabase-js` is intentionally pinned to `2.109.0`: it is the latest
version in this repository's verified range that both supports Node 20 and
provides the Storage streaming/existence APIs used by textbook ingestion.

## VPS Check application health contract

The worker publishes a short-lived Redis key `ops:worker:heartbeat` every 15
seconds (TTL 60 seconds). The payload contains only the timestamp, worker
profile, release SHA and listener count; it contains no credentials or job
data. The Web service exposes the signed `GET /api/ops/health` endpoint, which
combines Web, Worker, Postgres, Redis, Presenton and BullMQ queue checks.

For a production release, set `APP_MONITOR_SHARED_SECRET` in the Web service
and enter the same value once in VPS Check's admin monitor form. Keep the
secret in the Coolify/Railway secret stores only. Set `APP_RELEASE_SHA` to the
same immutable source SHA on Web and Worker so VPS Check can detect a split
release. The endpoint path is fixed to `/api/ops/health`; requests are HMAC
signed and timestamp-limited. A monitor can be disabled without deleting its
encrypted secret.

Do not paste the secret, signed headers, Redis URL, queue payloads or internal
dependency URLs into chat, tickets or logs. The first live canary must verify
the endpoint from VPS Check, then confirm the dashboard sample, latency trend,
queue counts and SHA parity before enabling sustained application alerts.

## Local dev (default: `AI_PROVIDER=fake`)

```bash
pnpm db:start        # supabase local stack
pnpm worker:dev       # tsx watch src/index.ts
```

With no `AI_PROVIDER` set (or `AI_PROVIDER=fake`), the worker uses the
deterministic, network-free fake gateway (`packages/ai-contracts/src/adapters/fake.ts`).
This is the default everywhere, including CI — no real model calls are ever
made in tests.

## Live smoke test against a real provider (opt-in, never run in CI)

To generate one real lesson plan through 9router with official DeepSeek fallback:

1. In your local `.env` (never commit real values), set:

   ```
   AI_PROVIDER=openai-compatible
   AI_ROUTING_ORDER=9router-primary
   AI_BASE_URL=https://router.example.test/v1
   AI_API_KEY=<your-9router-api-key>
   AI_BASE_URL_2=https://api.deepseek.com/v1
   AI_API_KEY_2=<your-official-deepseek-api-key>
   AI_MODEL_DEEPSEEK=deepseek-v4-flash
   AI_MODEL_FAST_JSON=<model name>
   AI_MODEL_PLANNER=<model name>
   AI_MODEL_WRITER=<model name>
   AI_MODEL_VALIDATOR=<model name>
   ```

2. Start the local stack and the worker:

   ```bash
   pnpm db:start
   pnpm worker:dev
   ```

3. In another terminal, run the web app (`pnpm dev`) and create + generate a
   lesson plan through the UI (or `POST /api/lesson-plans` then
   `POST /api/lesson-plans/[id]/generate`), or trigger `runGeneration`
   directly against a seeded `lesson_plans` row via a one-off script.

4. Watch the worker logs. Expect the run to move
   `retrieving → planning → generating → validating → completed`, and the
   resulting `lesson_plan_versions.content` to be:
   - schema-valid against `LessonPlanV1` (`parseLessonPlanV1`), and
   - populated with real `citations` referencing the selected curriculum
     outcomes.

   Every model call is logged as a row in `ai_usage_events` (`provider`,
   `model_alias`, `success`), so you can confirm calls actually happened
   against the real provider rather than the fake one.

5. With `AI_ROUTING_ORDER=9router-primary`, the live gateway tries the 9router
   combo endpoint first and fails over to the official DeepSeek endpoint on a
   provider/transport/timeout or malformed-JSON response. The writer still
   gets one schema repair; a final deterministic invalid response fails safely
   and refunds the reserved quota. `AI_API_KEY_2` is a separate DeepSeek
   credential; the 9router key is never reused for it. DeepSeek uses
   `AI_MODEL_DEEPSEEK` (default `deepseek-v4-flash`) while 9router keeps the
   task alias such as `content`.

6. Suggestions are queued on `curriculum.suggest`; the web request returns a job
   id quickly and polls the status route. Homeroom drafts use
   `ai.interactive.fast`; worksheet planning and rewrite use
   `ai.interactive.authoring`. Set `AI_SUGGEST_CONCURRENCY`,
   `AI_FAST_CONCURRENCY`, `AI_AUTHORING_CONCURRENCY`, and
   `LESSON_GENERATE_CONCURRENCY` between 1 and 8 per worker process, then scale
   Railway worker replicas horizontally for higher concurrency.

7. Set `AI_PROVIDER` back to `fake` (or unset it) afterwards — it is the
   default and the only provider exercised by the automated test suite.

**Do not commit real `AI_BASE_URL`/`AI_API_KEY`/model values.** Keep them in
your local `.env` only (see `.env.example` for the variable names).

## Isolated worker profiles

`WORKER_PROFILE` selects consumers before BullMQ workers are constructed. It
defaults to `all` for backward compatibility; any explicit unknown value stops
startup. Dedicated values are:

| Profile | Consumers |
|---|---|
| `fast` | `curriculum.suggest`, `ai.interactive.fast` |
| `authoring` | `lesson.generate`, `worksheet.generate`, `ai.interactive.authoring` |
| `media` | `derivative.generate` |
| `render` | `lesson.quality`, `artifact.render`, `worksheet.export` |
| `textbook` | `textbook.ingest`, `textbook.chunk`, `textbook.prepare`, `textbook.certify` |
| `all` | Every consumer above |

Textbook outbox/preparation/certification reconcilers run only in `all` or
`textbook`. Billing reconciliation runs only in `all` or `authoring`. Railway
service names equal to `worker` or ending in `-worker` use the worker start
path. OCR bootstrap is limited to `all` and `textbook` builds.

Configure worker replicas and health checks for the infrastructure you operate.

`PEXELS_API_KEY` (optional) enables real Pexels images on slides; images are
stored in the public Supabase Storage bucket `slide-images` at
`<derivativeId>/<slideId>.jpg`; unset means slides use the built-in icons.

## Textbook Plan A local verification

Plan A stops at reviewed, unpublished chunks. It does not embed, retrieve, or
publish textbook content. Run the maintained local gate from the repository
root using only local Supabase and Redis logical DB 15:

```bash
test -n "${ENV_FILE:-}" && test "${ENV_FILE#/}" != "$ENV_FILE" && test -f "$ENV_FILE"
set -a; source "$ENV_FILE"; set +a
export REDIS_URL=redis://127.0.0.1:6379/15
export BULLMQ_PREFIX="textbook-plan-a-gate-$(uuidgen | tr '[:upper:]' '[:lower:]')"
pnpm textbook:preflight
pnpm db:reset
node packages/db/scripts/textbook-plan-a-security-audit.mjs
pnpm exec vitest run --no-file-parallelism --maxWorkers=1
pnpm -r typecheck
pnpm --filter @soanday/web build
pnpm textbook:redis-cleanup
```

The preflight must pass before any reset, integration test, or Worker start. It
accepts only the local Supabase PostgreSQL/API ports and an initially empty
Redis DB15. Cleanup scans and deletes only the exact owned BullMQ prefix; never
flush DB15 and never inspect or select DB0. The private `textbooks` bucket has
one steady-state allowlist: `application/pdf` and `image/png`. Its audit also
requires canonical names/path tokens, exact per-object MIME, and a positive
integer metadata size; missing or NULL metadata fails closed.

The native dependency smoke is executable on the host or in the digest-pinned
Linux/Node 20.9 container documented by the runbook:

```bash
pnpm --filter @soanday/worker exec tsx scripts/textbook-native-packaging.mjs
```

It invokes the production PDF.js and Tesseract adapters, proves packaged
standard-font/CMap discovery, renders visible Base14 glyphs, maps OCR pixel
boxes into scale-1 PDF coordinates, recognizes the fixed vector fixture as
`VIET NAM`, and closes the worker. It does not require or read an environment
file.

Run the packaging smoke checks against a dedicated local worker environment.
