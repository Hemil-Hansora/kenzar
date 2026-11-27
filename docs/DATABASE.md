# Database Design

**Database:** PostgreSQL + pgvector  
**ORM/migrations:** Drizzle ORM + drizzle-kit  
**Application schema:** implemented in `packages/db`  
**Identity schema:** generated and managed by Better Auth

PostgreSQL is the source of truth for product and workflow state. GitHub is authoritative for source code and current PR state. pgvector is a retrieval subsystem, not an alternate source of truth.

## 1. Design principles

1. Scope every repository query through its GitHub installation and owner.
2. Keep GitHub installation credentials out of the database. Store only external installation identifiers and metadata.
3. Keep index generations immutable once ready. A repository points to one active generation; candidate generations never replace a working one until they are complete and current.
4. Separate logical findings from immutable finding occurrences. A finding tracks an issue across reviews; an occurrence records evidence in one review at one head SHA.
5. Keep detailed `review_file_tasks` and `ai_runs` records for retries, coverage, and cost attribution. `reviews.coverage` and `reviews.stats` are derived aggregate snapshots for convenient reads, not the only record of work.
6. Store review SHAs and a settings snapshot so the historical result is reproducible and not reinterpreted by future configuration changes.
7. Avoid broad cascades from repositories, PRs, or reviews into user-visible history. Disconnect is an explicit ordered job.
8. Keep source excerpts bounded. Do not persist complete repository mirrors or raw model prompts/responses by default.
9. Use UUIDs for internal primary keys and retain GitHub's numeric IDs in separate columns.

## 2. Better Auth identity tables

Better Auth owns its adapter tables, normally `users`, `sessions`, `accounts`, and `verifications` (exact names follow the installed adapter/version). Generate them using the installed Better Auth Drizzle integration. Do not hand-maintain or duplicate their columns.

Application ownership references `users.id` as text unless the generated adapter schema uses another compatible type. Confirm the exact type from the generated schema before creating application foreign keys.

## 3. GitHub installations, repositories, and settings

### `github_installations`

| Column                                        | Purpose                          |
| --------------------------------------------- | -------------------------------- |
| `id` UUID PK                                  | Internal identifier              |
| `owner_user_id` FK                            | Better Auth owner                |
| `github_installation_id` BIGINT UNIQUE        | GitHub App installation ID       |
| `account_login`, `account_type`               | GitHub account metadata          |
| `status`                                      | `active`, `suspended`, `deleted` |
| `created_at`, `updated_at`, `disconnected_at` | Lifecycle timestamps             |

Never store app private keys or installation access tokens here.

### `repositories`

| Column                                        | Purpose                                                                                          |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `id` UUID PK                                  | Internal identifier                                                                              |
| `installation_id` FK                          | Owning GitHub App installation                                                                   |
| `github_repo_id` BIGINT UNIQUE                | GitHub repository ID                                                                             |
| `owner`, `name`, `full_name`                  | Repository identity                                                                              |
| `default_branch`                              | Last known default branch                                                                        |
| `is_private`, `is_enabled`                    | Visibility and review toggle                                                                     |
| `active_index_generation_id` UUID nullable FK | Current usable index generation                                                                  |
| `index_status`, `index_error`                 | Current aggregate index state (`pending`, `indexing`, `ready`, `failed`) and last redacted error |
| `connected_at`, `disconnected_at`             | Connection lifecycle                                                                             |
| `deletion_status`                             | `null`, `pending`, `running`, `done`, `failed`                                                   |

The active-generation FK can be added after the `index_generations` table is created. Promotion updates the pointer in the same transaction that marks the candidate generation ready.

### `repository_settings`

One row per repository, created with defaults when the repository is connected.

- `repository_id` UUID PK/FK.
- `enabled_categories` JSONB, default `bug`, `security`, `performance`, `maintainability`, `testing`.
- `min_publish_severity` text, default `medium`.
- `merge_blocking_severity` text, default `critical`.
- `confidence_high` numeric, default `0.85`.
- `confidence_medium` numeric, default `0.70`.
- `auto_review` boolean, default true.
- `ignored_paths` JSONB glob array, default empty.
- `custom_instructions` text, length-limited.
- `version` integer, default 1; increment on accepted update.
- `updated_at` timestamp.

Add a check constraint for `0 ≤ confidence_medium ≤ confidence_high ≤ 1`. Validate categories, severities, glob count/length, and custom instruction length in Zod as well as the database where practical.

## 4. Immutable repository index generations

### `index_generations`

A generation is a complete index candidate for one repository commit and one parser/chunker/embedding configuration.

- `id` UUID PK; `repository_id` FK.
- `commit_sha`, `branch`, `tree_sha`.
- `status`: `queued`, `indexing`, `ready`, `partial`, `failed`, `superseded`.
- `config_hash`, `parser_version`, `chunker_version`, `embedding_model`, `embedding_dimensions`.
- `eligible_file_count`, `processed_file_count`, `skipped_file_count`, `failed_file_count`.
- `error_code`, `error_message` (redacted; no source content).
- `created_at`, `completed_at`, `promoted_at`.

Unique key: `(repository_id, commit_sha, config_hash)`. A partial/failed generation is never active. A new configuration produces a new generation rather than silently mixing parser or embedding versions.

### `indexed_files`

One row per path inside one generation:

- `id` UUID PK; `generation_id` FK; `repository_id` (denormalized for filters).
- `path`, `blob_sha`, `language`, `parse_status`.
- `imports` JSONB array of normalized import specifiers.
- `symbol_count`, `chunk_count`, `indexed_at`.
- Unique `(generation_id, path)`.

### `code_chunks`

One AST-aware chunk per declaration or bounded fallback region:

- `id` UUID PK; `indexed_file_id` FK; `repository_id` (denormalized); `path`.
- `symbol_name`, `qualified_name`, `signature` (nullable where unavailable).
- `kind`: `function`, `method`, `class`, `interface`, `type`, `enum`, `module`, `window`.
- `start_line`, `end_line`, `start_offset`, `end_offset` (1-based lines; offsets documented by parser implementation).
- `content`, `content_hash`, `metadata` JSONB.
- Generated `tsv` column combining `symbol_name` (higher weight) and `content` using the `simple` text-search configuration.
- Index by `(repository_id, path)`, `(indexed_file_id, start_line)`, and GIN on `tsv`.

Do not create a separate `symbols` or `dependencies` table in MVP. Keep symbol/import metadata on file/chunk rows until query requirements prove that normalized entities are needed.

### `chunk_embeddings`

- `id` UUID PK; `chunk_id` FK UNIQUE.
- `model`, `dimensions`, `embedding vector(1536)` for the selected default model.
- `created_at`.

The dimension shown is the current default (`text-embedding-3-small`, 1536). Keep the dimension in one validated configuration constant. Changing embedding model/dimension requires a new schema/index migration and full re-embedding; never mix vector dimensions in one index. Add a vector index (for example HNSW with cosine distance) after the table is populated enough to benchmark.

### Generation update behavior

For a new candidate generation:

1. Compare the target Git tree with the previous active generation by path and `blob_sha`.
2. Copy unchanged `indexed_files`, chunks, and embedding rows into the candidate generation so the candidate is a full snapshot without re-embedding unchanged content.
3. Fetch and parse changed/new files; do not copy removed paths.
4. Validate the candidate's counts, path uniqueness, SHA metadata, parser output, line ranges, and embeddings.
5. Promote atomically only if it is complete and still appropriate for the repository's current default branch.

This intentionally duplicates unchanged rows between generations for a simpler immutable model. Content-addressed shared file versions are a later optimization, not an MVP dependency. The old generation remains available until retention cleanup is safe.

## 5. Pull requests and reviews

### `pull_requests`

- `id` UUID PK; `repository_id` FK.
- `number`, `github_node_id`, `title`, `author_login`.
- `state` (`open`, `closed`, `merged`), `is_draft`.
- `base_branch`, `head_branch`, `head_sha`, `base_sha` (latest observed metadata; not a replacement for per-review SHAs).
- `html_url`, `created_at`, `updated_at`.
- Unique `(repository_id, number)`.

### `reviews`

- `id` UUID PK; `pull_request_id` FK.
- `request_key` text UNIQUE. Automatic reviews use the outbox event ID so retrying the write returns the existing review.
- `trigger` (`webhook`, `dashboard`, later `command`); `triggered_by` nullable user/GitHub login.
- `status`: `queued`, `running`, `succeeded`, `partial`, `failed`, `superseded`.
- Immutable `base_sha`, `head_sha`.
- `settings_snapshot` JSONB; `policy_version` text; `prompt_version` text.
- `assessment`: `approved`, `changes_recommended`, `blocked`, `inconclusive`.
- `merge_recommendation`: `ready`, `review_required`, `do_not_merge`, `unable_to_assess`.
- `summary` text.
- `coverage` JSONB aggregate by file, counts, reasons, and limitations (derived from `review_file_tasks`).
- `stats` JSONB aggregate for models, input/output tokens, tool steps, duration, and estimated cost (derived from `ai_runs`).
- `publication_started_at` records that a GitHub write may be outstanding. During recovery, look up the review marker rather than issuing another write.
- `check_run_started_at` reserves the create attempt. Reconcile an uncertain attempt by the Check Run external ID and owning app.
- `github_review_id`, `github_check_run_id`, `error_code`, redacted `error_message`.
- `created_at`, `started_at`, `analysis_completed_at`, `completed_at`. The analysis timestamp is separate from publication completion.

Do not add a unique constraint on `(pull_request_id, head_sha)`: intentional re-review of the same SHA is allowed. Request idempotency is handled by webhook delivery IDs and outbox idempotency keys.

### `review_file_tasks`

One row per changed file considered by one review:

- `id` UUID PK; `review_id` FK.
- `file_path`, `status`: `queued`, `running`, `succeeded`, `skipped`, `failed`.
- `skip_reason`, `error_code`, `attempt_count`.
- `base_blob_sha`, `head_blob_sha`.
- `candidates` JSONB containing bounded, validated P2 finding candidates.
- `context_manifest` JSONB containing IDs/metadata for snapshot, chunks, excerpts, and retrieval reasons (not huge source blobs).
- `started_at`, `completed_at`, `created_at`.
- Unique `(review_id, file_path)`.

This table is authoritative for file-level coverage and supports retrying one failed file without reconstructing the entire review.

### `ai_runs`

One row per model invocation:

- `id` UUID PK; `review_id` FK; `review_file_task_id` nullable FK.
- `purpose`: `analysis`, `verification`, `summary`, `explain`, `regenerate_fix`, or `embedding` where per-invocation tracking is useful.
- `provider`, `model`, `prompt_version`.
- `input_tokens`, `output_tokens`, `latency_ms`, `estimated_cost`.
- `status`, `error_code`, `created_at`, `completed_at`.

Do not store raw prompts/responses containing private code. Detailed run records are the source for aggregating `reviews.stats`.

## 6. Findings and lifecycle

### `findings` — logical issue

- `id` UUID PK; `pull_request_id` and `repository_id` FKs.
- `fingerprint` text; unique `(pull_request_id, fingerprint)`.
- `category`, `issue_type`, `title`, `summary`.
- `status`: `open`, `resolved`, `reopened`, `dismissed`.
- `first_seen_review_id`, `last_seen_review_id`.
- `dismissed_by`, `dismissed_reason`, `dismissed_at`.
- `created_at`, `updated_at`.

### `finding_occurrences` — immutable evidence in one review

- `id` UUID PK; `finding_id` and `review_id` FKs.
- `origin`: `ai` or `static`; nullable `rule_id` and `rule_version`.
- `path`, `start_line`, `end_line`, `base_sha`, `head_sha`.
- `severity`, `initial_confidence`, nullable `final_confidence`.
- `verification_status`: `pending`, `confirmed`, `refuted`, `uncertain`, `skipped`.
- `verification_note`, `explanation`, `evidence` JSONB, optional `suggestion`.
- `publish_status`: `pending`, `published`, `suppressed`, `failed`.
- `suppress_reason`, nullable `github_comment_id`, `created_at`.
- Unique `(finding_id, review_id)` for one occurrence of a logical issue per review.

The `evidence` value should contain short source snippets and/or structured references such as path, SHA, line range, and retrieval origin. Never use an arbitrary model-provided URL as evidence. `publish_status` is `pending`, `published`, `suppressed`, or `failed`; `suppress_reason` records the deterministic policy outcome.

### `finding_requests`

Asynchronous explain/regenerate-fix requests:

- `id` UUID PK; `occurrence_id` FK; `requested_by` FK to Better Auth user.
- `type`: `explain` or `regenerate_fix`.
- `status`: `queued`, `running`, `succeeded`, `failed`.
- `result` JSONB; redacted `error`; `model`; timestamps.

### `finding_feedback`

- `id` UUID PK; `finding_id` FK; `user_id` FK.
- `kind`: `false_positive`, `helpful`, `not_helpful`, `other`.
- Optional `comment`; `created_at`.

### Fingerprint and lifecycle rules

Fingerprint a stable combination of repository identity, category, issue type, enclosing symbol when known, normalized code context, and normalized title tokens. Never fingerprint on line number alone or raw model wording.

Reconciliation behavior:

1. Try exact `(pull_request_id, fingerprint)` first.
2. If no exact match, use a conservative fuzzy fallback (same path/category/symbol plus high title/context similarity) only when the match is unambiguous. Otherwise create a new finding.
3. New finding → `open`. Existing `open`/`reopened` seen again → update `last_seen_review_id`. Existing `resolved` seen again → `reopened`.
4. Existing `dismissed` stays dismissed even if rediscovered; record the occurrence but do not publish it.
5. A finding not seen in the current review becomes `resolved` only if its prior file was successfully reviewed in this review, or if the file was removed from the PR and overall coverage is complete.
6. Never resolve findings from a skipped or failed file, or when coverage is incomplete.
7. Preserve all historical occurrences. Dismissal stores actor, reason, and time; restoration from the UI is deferred.

## 7. Webhook and workflow tables

### `webhook_deliveries`

- `delivery_id` text PK (GitHub `X-GitHub-Delivery`).
- Optional `installation_id`, `repository_id` FKs.
- `event`, `action`, `status` (`received`, `processed`, `ignored`, `failed`).
- Redacted `error_code`, `received_at`, `processed_at`.

Do not store the full webhook body by default.

### `outbox_events`

- `id` UUID PK; `event_name`; `payload` JSONB containing IDs and small metadata only.
- `idempotency_key` text UNIQUE.
- `status`: `pending`, `dispatched`, `failed`.
- `attempts`, `last_error`, `available_at`, `dispatched_at`, `created_at`.

Use an index on `(status, available_at)` for due-row claims. Claim rows with `FOR UPDATE SKIP LOCKED`, move `available_at` forward as a delivery lease, and use `attempts` to fence writes from an expired claim.

## 8. Deferred table: `review_diagrams` (P11 only)

Do not create before P11. When enabled, store one row per review and diagram type (`execution_flow`, `architecture_impact`), validated graph data derived from AST/index records, generated Mermaid, source SHA, status (`queued`, `running`, `succeeded`, `failed`, `skipped`), skip reason, generator version, and timestamps. Diagram failures never affect review completion or assessment.

## 9. Constraints and indexes

Minimum uniqueness and indexes:

- `github_installations(github_installation_id)` unique.
- `repositories(github_repo_id)` unique; `repositories(installation_id, full_name)` indexed.
- `repository_settings(repository_id)` unique/primary key.
- `index_generations(repository_id, commit_sha, config_hash)` unique; index by `(repository_id, status, created_at)`.
- `indexed_files(generation_id, path)` unique.
- `code_chunks(repository_id, path)` and `(indexed_file_id, start_line)` indexes.
- `chunk_embeddings(chunk_id)` unique and vector index on `embedding`.
- `pull_requests(repository_id, number)` unique.
- `reviews(pull_request_id, created_at DESC)` index.
- `review_file_tasks(review_id, status)` index; `(review_id, file_path)` unique.
- `findings(pull_request_id, fingerprint)` unique; `(pull_request_id, status)` index.
- `finding_occurrences(review_id, path)` index; `(finding_id, review_id)` unique.
- `webhook_deliveries(delivery_id)` primary key.
- `outbox_events(idempotency_key)` unique; `(status, available_at)` index.

Add check constraints for confidence in `[0,1]`, confidence ordering in settings, valid positive line numbers, nonnegative counters, and enum-like text values where feasible. Use parameterized queries only.

## 10. Retrieval query shapes

- Vector search: filter by repository and active generation, order by cosine distance (`embedding <=> query_embedding`), return a bounded top K.
- Keyword search: filter by repository and active generation; use a generated `tsvector` with symbol names weighted above body text and `ts_rank` ordering.
- Exclude PR-changed paths from repository-wide retrieval when the review already supplies exact changed-file content.
- Merge rankings using reciprocal rank fusion (initial `k = 60`), then deduplicate overlapping chunks and return a bounded context set.

Measure the actual query plans and quality before changing indexes or ranking.

## 11. Disconnect and retention

Disconnect always disables new work and removes repository index generations, files, chunks, and embeddings. The user chooses:

- `history=keep`: retain a repository tombstone and PR/review/finding history read-only; remove all indexed source and vector data.
- `history=delete`: additionally delete feedback, finding requests, occurrences/findings, AI-run and file-task records, reviews, pull requests, settings, and finally the repository row, in explicit FK-safe order.

The disconnect worker must be idempotent and record its progress. Do not use broad cascade paths that can delete history before the user's choice is applied. Apply a separately documented retention policy to old inactive index generations after validating that no active review references them.
