# Implementation Roadmap

Build in vertical slices. Each phase must end with a demonstrable behavior and a testable exit gate. Give an AI coding agent `AGENTS.md` plus **one phase only**. Do not ask it to implement multiple phases at once.

The phase order intentionally establishes a diff-only baseline and evaluation harness before adding indexing and agent complexity. That gives the project a measurable comparison point.

## P0 — Inspect and establish the foundation

**Read:** `AGENTS.md`, `PRODUCT.md` §3, `ARCHITECTURE.md` §1–3 and §9, `DATABASE.md` §1–3.

- Inspect the existing repository before replacing anything. Document current scripts, routes, auth, data model, and review behavior.
- Preserve working behavior and add a baseline smoke test if an implementation already exists.
- Set up or stabilize Turborepo + pnpm, strict TypeScript, linting, and Vitest.
- Create `apps/web` (Next.js skeleton), `apps/api` (Hono health route), and only the needed `packages/shared`, `packages/db`, `packages/config`.
- Add validated environment loading and `.env.example`.
- Add Docker Compose PostgreSQL + pgvector.
- Add Drizzle/drizzle-kit and initial migrations for application identity references, GitHub installations, repositories, repository settings, webhook deliveries, and outbox events.
- Connect Inngest dev server to `/api/inngest` and register one no-op function.

**Exit criteria:** web and API start locally; database starts; clean migration applies; health route works; typecheck, lint, and tests pass from the root; Inngest dev UI sees the function.

## P1 — GitHub login, App installation, webhooks, and outbox

**Read:** `ARCHITECTURE.md` §4–6, §7–9; `DATABASE.md` §2–3 and §7; `GITHUB_INTEGRATION.md` §1–5; `SECURITY.md` §2–3.

- Integrate Better Auth GitHub login (Hono handler + Next.js client).
- Implement GitHub App install URL/callback and link installation to the authenticated owner.
- Persist installation and selected repository metadata; create settings defaults.
- Implement raw-body HMAC webhook verification and delivery dedupe.
- Route `installation`, `installation_repositories`, `pull_request`, and default-branch `push` events.
- Persist domain updates and outbox rows in one transaction.
- Add outbox dispatcher with best-effort immediate dispatch plus scheduled recovery; use ID-only payloads and idempotency keys.
- Dashboard slice: login and repository list with enable/disable state.

**Exit criteria:** owner can log in, install the App on a test repository, and see authorized repositories; invalid signature returns 401; duplicate delivery is a no-op; a simulated process crash after DB commit does not lose the pending outbox event; retry does not duplicate the effect.

## P2 — Diff-only baseline review

**Read:** `ARCHITECTURE.md` §5.3, §6–8; `DATABASE.md` §5 and §7; `GITHUB_INTEGRATION.md` §6–8; `REVIEW_ENGINE.md` §2 and §5. Defer static analysis and full publication/merge policy to P6/P9.

- Add `pull_requests`, `reviews`, `review_file_tasks`, and `ai_runs` persistence.
- Create repository settings defaults and capture settings snapshot/policy version on each review.
- Fetch PR metadata and changed file patches through Octokit.
- Implement `github/pull-requests/diff.ts` and fixture tests for valid right-side changed lines/hunks.
- Implement basic file eligibility and coverage recording.
- Make one model call per eligible file through the OpenAI adapter using diff-only context; this becomes evaluation mode `baseline`.
- Define Zod finding-candidate schema and validate path, line, category, severity, and evidence before persistence. Suggestion submissions are deferred until patch validation is available.
- Publish one GitHub review with valid inline comments and a deterministic coverage block.
- Add Check Run creation/completion with conservative neutral and cancelled outcomes for diff-only reviews; merge blocking is not enabled until P6 policy is complete.
- Re-check head SHA before publish; stale review becomes `superseded`.
- Add fingerprint markers and publication retry reconciliation.
- Automatic triggers are debounced; dashboard manual review may be added as a minimal trigger.

**Exit criteria:** opening a supported TS/JS PR creates a review and inline comments on valid changed lines; same request/retry does not duplicate comments; push during review supersedes it and posts nothing; per-file coverage is persisted.

## P3 — Evaluation harness and baseline numbers

**Read:** `REVIEW_ENGINE.md` §13 and `TESTING.md` §5–6.

- Add dry-run publication mode.
- Create at least 12 evaluation cases: planted, real, clean, and insufficient-evidence examples; include cross-file cases.
- Implement runner, one-to-one scorer, and JSON/Markdown result writer.
- Add `pnpm eval --mode baseline`.
- Record exact model, prompt, case-set, and scoring versions with results.

**Exit criteria:** baseline run is reproducible; result table is committed; known false positives and missed cases are documented.

**Recorded baseline:** [P3 results](../evals/results/p3-baseline/report.md) and [reproduction command](../evals/README.md).

## P4 — Tree-sitter indexing and immutable generations

**Read:** `ARCHITECTURE.md` §5.2; `DATABASE.md` §4 and §9–10; `REPOSITORY_INDEXING.md` §1–7.

- Add `index_generations`, `indexed_files`, `code_chunks`, and `chunk_embeddings` migrations.
- Fetch recursive Git trees at pinned default-branch SHAs; walk subtrees if response is truncated.
- Implement file filters, byte/file limits, and skip reasons.
- Implement Tree-sitter TS/JS parsing, symbol/import extraction, AST-aware chunking, line mapping, and fallback windows.
- Add fixture tests before enabling embedding generation.
- Add OpenAI embeddings through Vercel AI SDK and PostgreSQL keyword search.
- Build candidate generations incrementally by blob SHA; copy unchanged file/chunk/embedding records; process changed files; omit removed files.
- Promote only after validation and current-default-branch check; retain the previous active generation on failure.
- Add `index-repo` Inngest function, reindex endpoint, and dashboard index status.

**Exit criteria:** a fixture and mid-size test repository index at exact SHA; chunk line ranges are correct; second index with one changed file does not re-embed unchanged files; deleted paths disappear from the new generation; interrupted/failed generation leaves the old active generation usable; status/errors visible.

## P5 — Hybrid retrieval and single reviewer agent

**Read:** `REPOSITORY_INDEXING.md` §5–9; `REVIEW_ENGINE.md` §3–5 and §12–13; `SECURITY.md` §4.

- Implement `search_code` using vector + keyword candidates, reciprocal rank fusion, repository/generation filters, and changed-path exclusion.
- Implement exact pinned-SHA `read_file`, lexical `get_callers`, and heuristic `get_related_tests` tools.
- Implement bounded context assembly and provenance manifests.
- Implement one tool-using reviewer agent with step/token caps and max three concurrent files per review.
- Add `report_finding` with immediate Zod/path/line/evidence/suggestion validation.
- Keep the final free-form agent message non-authoritative; only accepted tool submissions become candidates.
- Add large-PR cap, per-file cap, and token-budget coverage reasons.
- Add `retrieval` and `agent` evaluation modes.

**Exit criteria:** retrieval tests report Recall@K/Precision@K; agent mode produces traceable candidates in dry-run; unauthorized path/SHA/tool requests are rejected; compare cross-file recall against baseline and address retrieval/prompt failures before adding complexity.

## P6 — Verification, finding lifecycle, policy, and assessment

**Read:** `DATABASE.md` §6; `REVIEW_ENGINE.md` §7–10; `GITHUB_INTEGRATION.md` §8.

- Add `findings` and `finding_occurrences` persistence with stable fingerprints.
- Implement exact-first and unambiguous fuzzy reconciliation.
- Implement open/resolved/reopened/dismissed transitions; a failed/skipped file never resolves a finding.
- Add targeted verifier for critical/high and selected medium findings.
- Implement deterministic publication, blocking, and assessment as pure functions.
- Make only verified critical findings block by default.
- Make incomplete coverage produce `inconclusive`, never `approved`.
- Add policy version and summary fallback; use code for coverage/assessment text.
- Map deterministic assessment to GitHub Check Run conclusions.
- Add `agent+verify` evaluation mode.

**Exit criteria:** policy and lifecycle unit tests cover precedence, confidence bands, dismissal, duplicate suppression, and partial coverage; critical findings require successful verification; stale reviews cannot affect active lifecycle; eval results cover all modes.

## P7 — Dashboard: reviews, findings, and settings

**Read:** `PRODUCT.md` §8–10; `ARCHITECTURE.md` §7; `DATABASE.md` §3, §5–7.

- Add overview, repositories, pull requests, review history/detail, finding detail, and settings pages.
- Show index generation status/freshness/error, review SHAs, per-file coverage, findings, verification details, and stats.
- Add manual review trigger and safe retry for retryable reviews.
- Add settings form with Zod validation and version bump.
- Ensure old reviews continue to use their own settings snapshots.
- Add authorization tests for every page/API route and cross-repository access.

**Exit criteria:** owner can operate the private test installation without direct DB access; every displayed statistic comes from persisted state; a user cannot access another user's installation/repository; settings affect only future reviews.

## P8 — Finding actions and manual command integration

**Read:** `ARCHITECTURE.md` §5.4 and §7; `DATABASE.md` §6–7; `REVIEW_ENGINE.md` §11; `GITHUB_INTEGRATION.md` §9.

- Implement finding dismissal with actor/reason/time and asynchronous Check Run reassessment.
- Add feedback persistence.
- Add `finding_requests` and `process-finding-request` for explain/regenerate-fix.
- Validate regenerated suggestions with original patch/range rules; never auto-post them.
- Add dashboard polling/status and request-result views.
- Optionally add `/review` issue-comment command only after explicitly adding and testing the necessary Issues permission and collaborator authorization.

**Exit criteria:** dismissing a blocker updates assessment when appropriate; explain/regenerate-fix requests complete asynchronously; failure never mutates a finding; dashboard reflects request status; command trigger, if implemented, rejects unauthorized comments.

## P9 — Static analysis hardening

**Read:** `REVIEW_ENGINE.md` §7–8; `REPOSITORY_INDEXING.md` §3–5; `SECURITY.md` §5; `TESTING.md` §2.

- Implement controlled TypeScript Compiler API diagnostics in an isolated temporary directory.
- Enforce safe tsconfig resolution: no arbitrary plugins, dependency installation, or repository code execution.
- Add a small Tree-sitter AST rule catalog with IDs/versions and fixture tests.
- Feed diagnostics into agent context and verification/policy pipeline without duplicating findings.
- Surface type-resolution and parse limitations in coverage.

**Exit criteria:** selected compiler diagnostics on changed lines create validated static findings; heuristic AST rules pass through verification; unsupported config/type-resolution cases are reported honestly; security tests prove no project code executes.

## P10 — Hardening, observability, and disconnect

**Read:** `SECURITY.md` in full; `ARCHITECTURE.md` §8–9; `DATABASE.md` §11; `TESTING.md` §3–7.

- Implement disconnect with explicit `history=keep|delete` choice and ordered idempotent worker.
- Add manual retry for eligible failed/partial reviews.
- Audit GitHub permissions against every actual API call.
- Audit secrets/source in logs, browser responses, DB rows, webhook records, and event payloads.
- Add prompt-injection fixtures and cross-repository isolation tests.
- Complete outbox recovery, GitHub rate-limit handling, stale-SHA handling, and correlated structured logging.
- Run integration/workflow suite and final evaluation set.
- Document local/private deployment, backup/restore, and operational limitations.

**Exit criteria:** both disconnect choices pass tests; private test PR review completes end-to-end; failures are visible and safely retryable; no known duplicate comments or stale publications; security gates pass; evaluation results and limitations are recorded.

## P11 — Review diagrams (only after P10)

**Read:** `REVIEW_ENGINE.md` §14; `DATABASE.md` §8; `ARCHITECTURE.md` §6–7.

- Add `review_diagrams` table and `generate-diagrams` function.
- Build execution-flow and architecture-impact graph candidates from Tree-sitter/index facts and changed files.
- Validate every node/edge against a real symbol/import/call relationship before rendering Mermaid.
- Allow the LLM to improve labels/explanations only; it cannot invent graph nodes or edges.
- Make diagram jobs independent, asynchronous, and non-blocking; persist per-diagram status and skip reason.
- Add endpoint and dashboard tab.

**Exit criteria:** each graph edge is traceable to indexed evidence; trivial changes can be skipped with a reason; diagram failure never affects review status, Check Run, or merge assessment.

## Working rules

- Complete a phase before starting the next. Do not add a later phase because a coding agent suggests it.
- If a phase is too large, cut scope within it and preserve the exit criteria for the vertical slice.
- Do not change a fixed decision in `PRODUCT.md` silently. Ask the owner and record any approved change in the product spec and affected design docs in the same commit.
- Keep migration history append-only.
- After each phase, update `AGENTS.md` current phase and record tests/results/known limitations.
