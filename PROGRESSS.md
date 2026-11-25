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
