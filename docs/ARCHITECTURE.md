# Architecture

## 1. Architecture style

Use a **modular monolith** in a Turborepo. The Next.js dashboard, Hono API, and Inngest functions are separate runtime entry points but share one codebase and one PostgreSQL database. Inngest owns durable execution and retries; it is not a second source of product state.

Do not introduce microservices, Kubernetes, a custom queue, or a separately deployed worker service in the MVP.

```mermaid
flowchart LR
  GH[GitHub App / GitHub API] -->|webhooks| API[Hono API]
  Browser --> WEB[Next.js Dashboard]
  WEB -->|REST + Better Auth session| API
  API --> DB[(PostgreSQL + pgvector)]
  API -->|same transaction| OUTBOX[Transactional outbox]
  OUTBOX --> DISP[Outbox dispatcher]
  DISP --> ING[Inngest]
  ING --> IDX[Indexing functions]
  ING --> REV[Review orchestrator]
  ING --> ACT[Finding request worker]
  IDX --> GH
  REV --> GH
  IDX --> DB
  REV --> DB
  REV --> AI[Vercel AI SDK / configured model gateway]
  IDX --> EMB[OpenAI embeddings]
```

## 2. Monorepo and dependency direction

```text
apps/
  web/                         Next.js App Router dashboard
  api/src/
    server.ts                  Hono application entry
    routes/                    Thin REST route handlers
    auth/                      Better Auth setup and authorization helpers
    github/
      installation/            GitHub App authorization and repository management
      webhooks/                Signature verification, delivery deduplication, event routing
      pull-requests/           GitHub PR reads and diff line mapping
    indexer/                   Git tree fetch, filters, parser, chunker, embeddings, generations
    review/                    Orchestrator, agent, tools, static checks, verifier, reconciliation
    policy/                    Pure publication, blocking, and assessment functions
    outbox/                    Outbox writer and dispatcher
    inngest/                   Inngest client, serve route, durable functions
packages/
  shared/                      Zod contracts, types, enums, error codes
  db/                          Drizzle schema, migrations, client, data access
  auth/                        Better Auth server factory and shared React client
  config/                      Shared TypeScript and lint configuration
evals/                         Labeled cases, runner, scorer, result artifacts
```

Dependency direction:

- `web → shared, auth`
- `api → shared, db, auth`
- `auth → db, env`
- `db → no app-level package`
- `shared → no app-level package`

`packages/auth` has two entry points: `.` exports the shared React client (web
bundle-safe) and `./server` exports the Better Auth server factory (API only).
Do not import `@repo/auth/server` from the web app; it would pull server
dependencies into the browser bundle.

Keep policy functions pure: they accept typed data and return decisions without I/O. Domain code stays in `apps/api` until a second app has a concrete need to import it.

Installation callbacks and webhook handlers share repository sync and outbox writes. Each workflow owns its transaction and passes it to the shared writes so repository state and events commit together.

## 3. Runtime responsibilities

### Next.js dashboard

- Renders repositories, indexing status, pull requests, reviews, findings, feedback, and settings.
- Uses TanStack Query for server state and polling asynchronous finding requests/reviews.
- Calls the Hono API through REST and the Better Auth client.
- Never receives the GitHub App private key or installation access tokens.
- Does not make authorization decisions; the API authorizes every read and mutation.

### Hono API

- Hosts Better Auth routes, REST endpoints, GitHub webhook intake, and the Inngest serve endpoint.
- Validates request parameters, query strings, and bodies with Zod.
- Authorizes every repository-scoped request using user → installation → repository ownership.
- Persists domain state and an outbox row in the same database transaction whenever work must be enqueued.
- Returns quickly from webhook requests; no LLM or indexing operation runs inside the webhook HTTP request.

### PostgreSQL + pgvector

- Product source of truth for installations, repositories, settings, reviews, findings, file tasks, model-run metadata, and workflow state.
- Stores immutable index generations, AST-aware chunks, and embeddings for retrieval.
- Stores only necessary source excerpts and evidence; GitHub remains authoritative for source code.

### Inngest

- Provides durable background execution, retries, concurrency, debounce, and scheduled outbox dispatch.
- Event payloads contain IDs and small metadata only. Workers fetch current records from PostgreSQL and source from GitHub at pinned SHAs.
- Every handler remains idempotent even when the same event is delivered more than once.

### GitHub adapter

- Creates short-lived installation tokens on demand.
- Fetches PR metadata, diffs, file content, and Git trees at exact SHAs.
- Creates review comments and Check Runs after deterministic validation and a final stale-SHA check.

### AI adapter

- Uses Vercel AI SDK and the OpenAI adapter. The API-local provider module reuses a configured client for model calls. Prompts and output validation live with their feature.
- Model names and token budgets are configured through validated environment variables.
- Do not add provider switching or a provider marketplace in MVP.

## 4. Transactional outbox

Any database state change that must cause background work writes an `outbox_events` row in the **same PostgreSQL transaction** as the domain change. This prevents the database commit from succeeding while the enqueue operation is lost.

Outbox row fields include event name, small ID-only payload, unique idempotency key, status, attempt count, next available time, last error code, and dispatch timestamps.

Dispatcher behavior:

1. Best-effort immediate dispatch after a successful domain transaction.
2. A scheduled Inngest function (`dispatch-outbox`) scans due rows at least once per minute.
3. Claim due rows using `SELECT … FOR UPDATE SKIP LOCKED` inside a short transaction. Advance `available_at` to lease the row and increment attempts to fence late completions from expired leases.
4. Send to Inngest with the row's idempotency key as the event ID.
5. Mark dispatched only after the enqueue call succeeds.
6. On send failure, set a bounded exponential backoff through `available_at`. A worker crash leaves the row eligible when its lease expires.

The dispatcher is at-least-once. Consumers must check persisted state and be idempotent. Do not describe the outbox as exactly-once delivery; the target is exactly-once _effect_ through idempotency.

## 5. Main workflows

### 5.1 Webhook intake

1. Read raw request bytes.
2. Verify `X-Hub-Signature-256` with HMAC-SHA256 and constant-time comparison before parsing JSON.
3. Start a transaction and claim `X-GitHub-Delivery` in `webhook_deliveries`. A completed duplicate returns `200` and stops.
4. Validate event/action and installation/repository ownership.
5. Commit the delivery status, domain writes, and outbox event together so a rolled-back delivery can be retried.
6. Return `200` promptly. The background worker performs indexing/review work.

### 5.2 Repository indexing (`index-repo`)

1. Resolve default-branch commit SHA and Git tree.
2. Create a candidate `index_generations` row pinned to the commit and parser/chunker/embedding configuration versions.
3. Discover files, filter paths, and compare blob SHAs with the previous active generation.
4. Reuse unchanged file chunks and embeddings by copying their records into the candidate generation; fetch and parse only changed/new files. Remove deleted paths from the candidate generation.
5. Parse with Tree-sitter, extract imports/symbols, chunk source, embed changed chunks, and validate counts/line ranges.
6. Before promotion, confirm the default branch still points to the candidate SHA (or that the request policy explicitly allows an older pinned commit).
7. In a short transaction, mark the generation ready and switch `repositories.active_index_generation_id` to it.
8. If the run fails or becomes stale, mark it failed/superseded and leave the previous active generation untouched.

Detailed parser and chunk rules are in `REPOSITORY_INDEXING.md`.

### 5.3 Pull request review (`review-pr`)

The webhook path emits `pr.review.requested { repositoryId, prNumber, headSha, action }`. The review workflow resolves the PR through its owning repository.

P2 intake reads the diff with a token scoped to the target repository, then atomically writes PR metadata, the pinned review, and its file tasks. The outbox event ID supplies the review request key. Intake leaves a usable snapshot queued for analysis and records an inconclusive failure when GitHub cannot provide the full file list. Source patches stay in process.

When the review model and gateway key are configured, each file analysis runs in an individual Inngest step. The step reacquires the GitHub file page and checks the repository, base SHA, head SHA, and file blob SHA. Analysis persists the validated candidates and run metrics before returning. The review records the analysis completion timestamp while awaiting publication.

After P2 analysis, the publication step applies the baseline policy and attempts one GitHub COMMENT review with deterministic coverage and eligible findings. An atomic database claim records the plan before the write. A retry reconciles the signed review marker in GitHub before completing the database record. Separate Check Run steps start a check on the pinned head and update it after publication. A retry recovers an existing GitHub check by its external ID before updating it.

1. **Create review:** fetch PR metadata; persist exact base/head SHAs and settings snapshot; create a Check Run in progress.
2. **Load files:** fetch changed files and patches; parse valid right-side diff lines; create one `review_file_tasks` row per file, including skipped files and reasons.
3. **Assemble context:** use exact changed-file content at pinned SHAs, Tree-sitter chunks from a compatible base generation, direct imports/callers, tests, config, and hybrid retrieval.
4. **Static checks:** run bounded TypeScript diagnostics and the enabled Tree-sitter AST rule catalog.
5. **Review files:** invoke one bounded AI reviewer agent per eligible file, with per-review concurrency initially set to 3.
6. **Validate and verify:** validate candidates deterministically; verify critical/high findings and selected medium findings according to policy.
7. **Reconcile:** match findings to logical issues and preserve immutable occurrences.
8. **Assess:** pure policy code computes publication decisions, coverage status, assessment, and merge recommendation.
9. **Publish:** re-fetch PR head SHA; if stale, mark superseded and publish nothing. Otherwise publish one GitHub review with inline comments and complete the Check Run.
10. **Summarize/finalize:** model writes optional summary prose; deterministic fallback is used on failure. Persist aggregate coverage and stats; status becomes `succeeded` only when coverage is complete, otherwise `partial`.

Each durable stage should use named Inngest steps so retries resume from completed steps. Re-running a stage must remain idempotent.

Concurrency rules:

- At most one active review per PR at a time; a newer head SHA supersedes older in-flight work.
- Automatic synchronize triggers wait 10 seconds in a durable Inngest step. Intake compares each event with the current GitHub head, so only the current event can start analysis and out-of-order delivery cannot discard it.
- Manual requests bypass the automatic debounce, but stale-SHA and idempotency protections still apply.
- Global review concurrency and per-review file concurrency are bounded and configurable.

### 5.4 Finding actions

- **Dismiss:** update dismissal metadata in a transaction and enqueue `review/reassess`; recompute assessment and Check Run without running the AI reviewer again.
- **Explain / regenerate fix:** create a `finding_requests` row and outbox event. The worker uses the occurrence's pinned head SHA, diff hunk, evidence, and verification note. It does not mutate the original finding.
- **Feedback:** persist the user's feedback and optional comment; do not let feedback silently change the current review policy.

### 5.5 Repository disconnect

`DELETE /repositories/:id?history=keep|delete` requires explicit user choice.

1. Authorize the owner and mark the repository disabled/disconnected.
2. Reject new review/index jobs and ignore later webhooks for that repository.
3. Enqueue an idempotent `repo/disconnect` job.
4. Delete index generations, chunks, and embeddings.
5. If `history=delete`, delete finding actions, occurrences/findings, requests/feedback, reviews, PRs, settings, and repository row in the documented order.
6. If `history=keep`, retain a repository tombstone and historical PR/review/finding data read-only, but remove source index data.
7. Record completion/failure state without retaining private source or credentials.

No broad cascade from a repository row is allowed to silently erase review history.

## 6. Inngest functions

| Function                  | Trigger                     | Responsibility                                    |
| ------------------------- | --------------------------- | ------------------------------------------------- |
| `dispatch-outbox`         | Cron, at least every minute | Claim and dispatch pending outbox rows            |
| `index-repo`              | `repository.index.requested`      | Build and promote an index generation             |
| `review-pr`               | `pr.review.requested`          | Run the complete pinned-SHA review pipeline       |
| `reassess-review`         | `review/reassess`           | Recompute policy and update the Check Run         |
| `process-finding-request` | `finding/request.created`   | Explain or regenerate a suggestion asynchronously |
| `disconnect-repo`         | `repo/disconnect`           | Perform ordered, idempotent deletion              |
| `generate-diagrams`       | `review/diagrams.requested` | Added only in P11                                 |

Check the installed Inngest version's types and docs for exact debounce, concurrency, cron, and step APIs. Start with coarse-grained steps; split a function only when it improves recovery or observability.

## 7. REST API

Prefix application endpoints with `/api/v1`. All route inputs and outputs use shared Zod schemas in `packages/shared`.

Conventions:

- JSON request/response bodies.
- Better Auth session required on all routes except webhook intake and the Inngest handler.
- Authorize every repository, PR, review, finding, and finding request against the logged-in user's installations.
- Cursor pagination for list endpoints.
- Stable error body: `{ error: { code, message, requestId } }`.
- Mutations idempotent where practical.
- Never return GitHub installation tokens, private keys, or raw provider credentials.

| Area                  | Endpoints                                                                                                                                                                                                        |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Auth/user             | Better Auth `/api/auth/*`, `GET /api/v1/me`, `GET /api/v1/overview`                                                                                                                                              |
| GitHub                | `GET /api/v1/installations`, `GET /api/v1/github/install-url`, installation callback, `DELETE /api/v1/installations/:id`                                                                                         |
| Repositories          | `GET /api/v1/repositories`, `GET /api/v1/repositories/:id`, `POST .../:id/enable`, `/disable`, `/reindex`, `GET .../:id/index-status`, `DELETE .../:id?history=keep\|delete`                                     |
| Settings              | `GET /api/v1/repositories/:id/settings`, `PATCH /api/v1/repositories/:id/settings`                                                                                                                               |
| Pull requests/reviews | `GET /api/v1/repositories/:id/pull-requests`, `GET /api/v1/pull-requests/:id`, `POST .../:id/review`, `GET /api/v1/reviews`, `GET /api/v1/reviews/:id`, `GET .../:id/findings`, `POST /api/v1/reviews/:id/retry` |
| Findings              | `GET /api/v1/findings/:id`, `POST .../:id/dismiss`, `/feedback`, `/explain`, `/regenerate-fix`                                                                                                                   |
| Finding requests      | `GET /api/v1/finding-requests/:id`                                                                                                                                                                               |
| Diagrams              | `GET /api/v1/reviews/:id/diagrams` (P11 only)                                                                                                                                                                    |
| Webhook               | `POST /api/webhooks/github`                                                                                                                                                                                      |

`POST /pull-requests/:id/review` returns a queued review ID and does not wait for AI work. Retry rejects superseded and non-retryable reviews. A settings change affects future reviews only; each review retains its own settings snapshot.

Better Auth GitHub login is OAuth identity. The GitHub App installation is a separate authorization flow for repository access; the callback links the installation to the authenticated owner.

## 8. Operational and observability principles

Carry correlation identifiers across the workflow:

`webhook_delivery_id → outbox_event_id → review_id → review_file_task_id → ai_run_id → inngest_run_id → github_review_id/check_run_id`.

Structured logs may include IDs, state transitions, timestamps, durations, token counts, model names, and error codes. They must not contain source code, raw prompts, raw model responses with private code, tokens, or secrets.

Track at minimum:

- Index generation duration, freshness, processed/skipped/failed file counts, and promotion failures.
- Review duration, per-file outcomes, coverage, token/cost totals, tool steps, and model latency.
- Verification confirmation/refutation/uncertain rates.
- Finding publication/suppression reasons and duplicate prevention.
- GitHub API errors, rate-limit events, Check Run failures, and stale-SHA supersessions.
- Outbox age, retry count, and dispatch failures.

## 9. Local development

Use Docker Compose for PostgreSQL + pgvector, `pnpm dev` for web and API, the Inngest dev server, and a webhook tunnel for test GitHub deliveries. Use a dedicated test GitHub App and test repositories. Store local secrets in ignored `.env` files and commit only `.env.example` with placeholder values.
