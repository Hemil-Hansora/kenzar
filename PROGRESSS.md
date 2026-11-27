# Project progress

Append an entry at the bottom when a major feature, workflow, or roadmap phase lands. Include the date, phase, what shipped, what was verified, and any remaining work that affects the milestone. Record corrections in a new entry and preserve earlier entries. See the [roadmap](docs/ROADMAP.md) for phase exit criteria.

## 2026-11-25 — P1 baseline (`4819c32`)

- **Implemented** — Better Auth GitHub sign-in is wired to the API and web app. Webhook intake verifies raw-body signatures, deduplicates deliveries, and writes pending outbox events for eligible requests.
- **Verified** — `pnpm typecheck --force`, `pnpm lint`, `pnpm test` (40 passed), and `pnpm build` passed. HTTP smoke tests returned `200` for `/health` and `/api/inngest`, and `401` for an unsigned webhook.
- **Open** — GitHub App installation and repository sync, owner-scoped repository controls, and outbox dispatch with scheduled recovery. Webhook retry handling can drop work after the delivery ID is recorded, and PR `synchronize` events bypass repository enable and auto-review checks. Live GitHub OAuth, migrations, and database-backed retries remain unverified.

## 2026-11-25 — P1 installation, repository management, and outbox recovery

- **Implemented** — Added GitHub App installation with session-bound state, PKCE, and account verification through Octokit. Repository sync creates default settings and initial index requests. The dashboard lists and toggles repositories for the linked owner.
- **Implemented** — Webhook deduplication, domain writes, and outbox inserts now commit together. PR `synchronize` events honor repository enable and auto-review settings. The dispatcher sends immediately when possible and recovers pending events on a one-minute Inngest schedule.
- **Verified** — Typecheck, lint, web build, and all 48 API tests passed with isolated PostgreSQL. Existing migrations applied to an empty database. A local Inngest server dispatched a pending event on schedule.
- **Open** — Run the P1 exit check with a real GitHub App and test repository. This workspace still needs the GitHub App slug, client ID, and client secret. Setup instructions are in the [README](README.md#github-setup-p1).

## 2026-11-25 — P1 credential setup correction

- **Corrected** — The root `.env` already contained the OAuth App credentials under the GitHub App variable names. Moved them to the login keys and set the GitHub App client ID returned by GitHub. The installation flow now discovers the slug from GitHub and resolves key paths relative to the repository root.
- **Verified** — The running API generated the login URL with the configured OAuth App client ID. GitHub accepted the App ID and key, and the installation client generated the App's install URL. Typecheck, lint, and 48 tests passed.
- **Open** — The GitHub App client secret still needs to be set. A browser sign-in and a live installation on a test repository remain unverified.

## 2026-11-25 — P1 recovery for existing GitHub installations

- **Implemented** — The dashboard can link an existing GitHub App installation through the same session-bound callback and PostgreSQL transaction used for a new installation. GitHub supplies the installation ID for the verified user. The API reports callback URL and credential mismatches with specific configuration messages.
- **Verified** — GitHub returned one active installation for the configured App and rejected the local authorization callback URL with `redirect_uri_mismatch`. The PostgreSQL integration test exercised the dashboard callback and verified repository settings and the pending outbox row. All 54 tests passed with isolated PostgreSQL.
- **Open** — Register `http://localhost:3000/api/v1/github/callback` on the GitHub App, then complete **Link existing installation** in the dashboard to verify live P1.

## 2026-11-26 — Kenzar sign-in and repository UI

- **Implemented** — Applied the Kenzar design tokens and Geist typography to the existing sign-in and repository screens. Added shared controls, a collapsible workspace sidebar, responsive repository rows, and accessible status messages. GitHub, session, pagination, and review toggle logic continue to use their existing contracts.
- **Verified** — The production web build passed. Chromium checks with mocked API responses covered light and dark themes, keyboard focus, sidebar persistence, five viewport widths, GitHub action requests, pagination, review toggles, and loading, empty, and error states.

## 2026-11-26 — P1 complete

- **Verified** — The local `kenzar` database recorded one active owner-linked installation with its selected repository and default settings. The local Inngest scheduler dispatched the initial pending event after a previous failed send. An unsigned webhook returned HTTP 401. The existing PostgreSQL integration tests cover duplicate deliveries and retry after a commit.

## 2026-11-26 — P2 pull request diff intake

- **Implemented** — Added a read-only GitHub PR diff reader and unified diff parser. The reader checks the repository, paginates changed files, and rejects snapshots when the base or head changes. The parser maps changed lines, distinguishes unavailable and invalid patches, and checks inline ranges against a single hunk.
- **Verified** — The reader fetched two changed files from an open PR using a repository-scoped GitHub App token. Typecheck, lint, and 69 tests passed in the default test run.
- **Open** — Persist reviews and per-file work, then wire the diff reader into the baseline workflow.

## 2026-11-26 — GitHub module layout

- **Refactored** — Grouped GitHub code and tests into `installation/`, `webhooks/`, and `pull-requests/`. Installation and webhook processing now call shared repository sync and outbox writes with their own transaction. HTTP routes, event contracts, and the database schema remain the same.
- **Verified** — Typecheck, lint, and all 71 tests passed with isolated PostgreSQL. The relocated GitHub App client resolved the configured private key and generated a live install URL.

## 2026-11-27 — P2 review intake and persistence

- **Implemented** — The Inngest review function resolves enabled repositories, reads GitHub with a repository-scoped installation token, and atomically persists PR metadata, pinned review SHAs, a settings snapshot, and file tasks. The outbox event ID deduplicates writes. Stale requests are ignored and a current head supersedes older queued reviews. Missing, invalid, and oversized patches have explicit coverage reasons. The migration also adds per-invocation AI run storage.
- **Verified** — Typecheck and lint passed. All 76 API tests passed with isolated PostgreSQL, including concurrent retries, stale events, disabled repositories, incomplete file lists, and token scoping. The migration applied on an empty database and upgraded a P1 database with existing data. A local Inngest run completed for an event targeting an unavailable repository.
- **Open** — Add the OpenAI call and deterministic candidate validation, then wire up GitHub publication, Check Runs, retry reconciliation, and automatic debounce. Eligible reviews remain queued after intake.

## 2026-11-27 — P2 diff-only OpenAI analysis

- **Implemented** — With `OPENAI_API_KEY` and `REVIEW_MODEL` configured, each eligible file runs one required finding submission in a durable Inngest step. The step checks the pinned base, head, and blob before analysis. It validates finding ranges and evidence against changed lines, persists candidates and invocation metrics, and records aggregate coverage.
- **Verified** — Typecheck, lint, and all 82 API tests passed with isolated PostgreSQL. The tests exercised the AI SDK with a mocked OpenAI endpoint, stale-head suppression, and replay after a model result was committed. The migration applied to a fresh database and preserved existing queued work on upgrade.
- **Open** — Run against a live OpenAI model when credentials are configured. Add retry-safe GitHub review publication and Check Runs, then wire automatic debounce. Analysis runs sequentially and records provider failures per file. Suggestions remain outside the baseline submission contract.

## 2026-11-28 — Configurable AI gateway

- **Implemented** — Moved the reusable OpenAI adapter client into the API's AI module. The baseline reviewer receives a configured model and retains its prompt and finding validation. Environment settings select the API key, base URL, model, request format, output limit, timeout, and review token budget.
- **Verified** — The mocked MeshAPI call targeted its Chat Completions path, used the configured credentials and model, requested a single findings submission, and validated the returned candidates. The direct Responses path also passed. Typecheck, lint, and all 83 API tests passed with isolated PostgreSQL.
- **Open** — Verify the selected model against live MeshAPI using the owner's configured credentials.

## 2026-11-28 — P2 GitHub review publication

- **Implemented** — The review workflow now applies baseline policy and submits a single GitHub COMMENT review with deterministic coverage and eligible inline findings. It rechecks the pinned PR refs before each write and uses signed review/comment markers to reconcile retries and suppress duplicate inline comments. An indexed GitHub rejection can remove the identified comments and retry once.
- **Verified** — Typecheck, lint, and all 87 tests passed with isolated PostgreSQL. GitHub fixtures covered a stale head, a lost response with delayed visibility, a duplicate finding on a separate review, and an indexed 422. The publication migration applied to an empty database and upgraded the prior schema.
- **Open** — Verify with a live GitHub write, implement Check Runs, and debounce automatic pushes. If GitHub never exposes a review marker after an uncertain write, publication remains unconfirmed for investigation. GitHub's final PR read and review write are separate requests.

## 2026-11-28 — P2 GitHub Check Runs

- **Implemented** — Reviews with a configured model start an AI PR Review check on the pinned head. The workflow reserves creation in PostgreSQL and recovers an uncertain create via GitHub's external ID scoped to the app and commit. After publication, it rechecks the PR and completes the check as success, neutral, or cancelled. Workflow failure handling attempts to close an existing check with a conservative outcome.
- **Verified** — Typecheck, lint, and all 91 tests passed with isolated PostgreSQL. GitHub fixtures covered lost create responses, filtering out checks owned by another app, success, incomplete coverage, and changed heads. The Check Run migration applied to a fresh database and upgraded the previous schema.
- **Open** — Verify publication and Check Runs on a live PR, then add automatic push debounce. Existing published reviews are not backfilled.

## 2026-11-28 — P2 baseline complete

- **Implemented** — Push events wait 10 seconds before review intake. Intake skips a head that is no longer current, even if its webhook arrives late. A diff-only pass with nothing to report now explains its limits in the GitHub review and completes its Check Run as neutral.
- **Verified** — The owner's live test confirmed a GitHub review and the matching database record with a Check Run ID. All 93 tests passed with isolated PostgreSQL. The new fixtures ran the current head from intake to publication, verified an inline comment on the added line for a supplied finding, and verified a neutral empty result. A local Inngest smoke test confirmed the push waits while an opened PR proceeds directly.
- **Open for P3** — The live baseline missed an assignment to a constant. Add that case to the evaluation set and measure model misses separately from validation rejections. Live inline and rapid-push cases were exercised with fixtures rather than a second live GitHub write.

## 2026-11-28 — P3 evaluation and baseline

- **Implemented** — `pnpm eval --mode baseline` reviews 16 saved cases using the P2 file plan and model. It pairs validated findings with hand-labeled examples and writes JSON and Markdown reports locally. The case set includes a real PR with a later fix, cross-file defects, clean changes, insufficient evidence, and text that tries to instruct the reviewer.
- **Verified** — Typecheck and lint passed. All 97 API tests passed with a migrated, isolated PostgreSQL database. The live Mesh API run covered all 16 cases in 19 model calls. It matched 5 of 12 labeled defects and reported 2 unexpected findings. The constant assignment case had one candidate that failed the location check. The [baseline reports](evals/README.md#read-the-results) record the full results and settings.
- **Follow-up** — Investigate why 15 of 23 submitted candidates failed the location check. The reported cross-file recall uses location and category matches on five examples. The model received only the diffs.
