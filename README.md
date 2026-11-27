# Kenzar — AI PR Reviewer

A GitHub App that reviews pull requests with repository-aware context. This
repository currently contains the **P1 integration**: GitHub sign-in, App
installation and repository management, webhook intake, and durable outbox
dispatch. See [project progress](PROGRESSS.md) for the latest verification.

For the product specification, see [`docs/`](docs/README.md).

## Structure

```text
apps/
  api/                        Hono REST API (@repo/api)
    src/
      app.ts                  composition root — the only wiring site
      server.ts               bootstrap + graceful shutdown (SIGTERM/SIGINT)
      core/                   errors, response envelope, logger, validation, types
      middleware/             request-context, error-handler
      modules/<name>/         <name>.repository.ts | .service.ts | .routes.ts
packages/
  shared/   @repo/shared      Zod DTOs, error codes, envelope types (no runtime deps)
  db/       @repo/db          Drizzle schema, createDb(url) factory, migrations
  auth/     @repo/auth        Better Auth server factory (`@repo/auth/server`) and shared React client (`.`)
  env/      @repo/env         Zod env schemas, typed env, fails fast at boot
  typescript-config/          shared tsconfigs
```

Dependency direction: `apps → packages`. `@repo/shared` imports nothing
internal; `@repo/db` never reads `process.env` (the URL is passed in).

## Prerequisites

- Node.js 22+ and pnpm (`corepack enable`)
- Docker (for PostgreSQL)

## Getting started

```bash
pnpm install

# start PostgreSQL + pgvector
docker compose up -d

cp .env.example .env      # .env lives at the REPO ROOT — never apps/api/
pnpm db:migrate

pnpm dev            # API on http://localhost:3000, web on http://localhost:3001
pnpm inngest:dev    # Inngest dev server on http://localhost:8288
                    # (discovers /api/inngest and registers dispatch-outbox)
```

### GitHub setup (P1)

**1. GitHub OAuth App for dashboard login**

Register an [OAuth App](https://github.com/settings/developers) with homepage
`http://localhost:3001` and callback `http://localhost:3000/api/auth/callback/github`.
Set its Client ID and secret as `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`
in the root `.env`.

**2. GitHub App for repository access**

1. Go to <https://github.com/settings/apps> → **New GitHub App**.
2. GitHub App name must be globally unique (e.g. `hemil-kenzar-reviewer`).
3. Homepage URL: `http://localhost:3001`
4. **Webhook**: Active; Webhook URL must be publicly reachable — for local dev
   run a tunnel (`cloudflared tunnel --url http://localhost:3000` or ngrok) and
   use `https://<tunnel>/api/webhooks/github`; generate a random webhook secret
   and keep it for `GITHUB_WEBHOOK_SECRET` in `.env`.
5. **Permissions** (least privilege, per `docs/GITHUB_INTEGRATION.md` §2):
   Repository permissions — Metadata: Read-only, Contents: Read-only,
   Pull requests: Read and write, Checks: Read and write. Issues: none.
   Subscribe to **Pull request** and **Push**.
6. Where can this App be installed: `Only on this account` (recommended for
   a test app).
7. Under **Post installation**, use `http://localhost:3000/api/v1/github/setup`
   as the Setup URL and enable **Redirect on update**. Under **Identifying and
   authorizing users**, add `http://localhost:3000/api/v1/github/callback` as a
   Callback URL. Leave **Request user authorization (OAuth) during installation**
   off. The setup handler starts the authorization step to verify the GitHub
   identity and installation access.
8. Set `GITHUB_APP_ID`, `GITHUB_APP_CLIENT_ID`, and `GITHUB_APP_CLIENT_SECRET` in
   the root `.env`. Set `GITHUB_APP_PRIVATE_KEY_PATH` to an absolute path or a
   path relative to the repository root. Restart the API after editing `.env`.
   GitHub supplies the App slug from its registered metadata.
9. Sign in to the dashboard, select **Connect GitHub App**, choose a dedicated
   test repository, and authorize the GitHub App using the same GitHub account.
   The repository will appear in the dashboard, where you can enable reviews.
   If the App is already installed, use **Link existing installation** to link
   the single installation available to your GitHub account. If GitHub returns
   multiple installations, use **Connect GitHub App** to select one.
   Organization repositories require administrator access for the linked GitHub user.
   Start the connection from the dashboard again to resync organization additions
   made by another user.

If the API uses a different base URL from the local default, set
`NEXT_PUBLIC_API_URL` in the web build environment and update `BETTER_AUTH_URL`,
`WEB_ORIGIN`, and the GitHub redirect settings to match. Session cookies require
the API and dashboard to use the same site.

Sessions are stored by Better Auth in the `user`/`session`/`account`/
`verification` tables it generates (do not hand-edit those tables).

To wipe the local database and start over:
`docker compose down -v` (also deletes the `kenzar_pgdata` volume), then
re-run `docker compose up -d` and `pnpm db:migrate`.

## Git hooks

Husky runs on every commit (`.husky/pre-commit`):
`lint-staged` (oxfmt + oxlint on changed files) followed by `pnpm typecheck`.
Install hooks with `pnpm install` (the `prepare` script runs husky).

## Commands

| Command                             | Purpose                                          |
| ----------------------------------- | ------------------------------------------------ |
| `pnpm dev`                          | run the API and dashboard in dev mode            |
| `pnpm build`                        | build all workspaces                             |
| `pnpm typecheck`                    | strict TypeScript across the repo                |
| `pnpm lint`                         | oxlint                                           |
| `pnpm format` / `pnpm format:check` | oxfmt write / verify                             |
| `pnpm test`                         | Vitest suites                                    |
| `pnpm db:generate`                  | generate a Drizzle migration from schema changes |
| `pnpm db:migrate`                   | apply migrations (requires a reachable DB)       |

Env vars are declared in `turbo.json` `globalEnv` so caches invalidate on
change. Copy `.env.example` to `.env` for local values.

## The response envelope

Every endpoint returns one shape. Dates are ISO strings on the wire.

```jsonc
// success
{ "success": true, "data": { }, "requestId": "…" }
// paginated
{ "success": true, "data": [ ], "meta": { "page": 1, "limit": 20, "total": 2 }, "requestId": "…" }
// error
{ "success": false, "error": { "code": "NOT_FOUND", "message": "…", "details": { } }, "requestId": "…" }
```

Error codes are fixed in `@repo/shared` (`ERROR_CODES`). Services throw
`AppError` subclasses; only the error-handler middleware converts them into
HTTP responses. Unknown errors return a generic 500 without leaking internals.

## Adding a module

A module is one folder in `apps/api/src/modules/<name>/` plus one wiring line:

1. **DTOs** — Zod schemas in `packages/shared/src/modules/<name>.ts`
   (request inputs, wire output shape). Export them from the package index.
2. **Table** — Drizzle table in `packages/db/src/schema/index.ts`, then
   `pnpm db:generate` to create the migration.
3. **Repository** — `<name>.repository.ts`: a storage-agnostic interface
   plus the Drizzle implementation. Translate driver-specific errors
   (e.g. unique violation `23505`) into `AppError` subclasses here.
4. **Service** — `<name>.service.ts`: business logic only. Depends on the
   repository **interface**; no HTTP types, no Drizzle. Maps DB rows to the
   wire DTO.
5. **Routes** — `<name>.routes.ts`: a controller factory
   `createNameRoutes(service)` returning a `Hono` sub-app. Validate with the
   shared `validate()` wrapper; return `ok()` / `paginated()` envelopes.
   Never build error responses here.
6. **Wire** — in `app.ts`: instantiate the service with its repository and
   register the routes:
   ```ts
   const fooService = new FooService(new DrizzleFooRepository(deps.db));
   apiV1.route("/foo", createFooRoutes(fooService));
   ```
7. **Tests** — service tests against an in-memory fake repository
   (hand-written, mirroring the real repo's error contract) and route tests
   via `app.request()`.

## Adding a package

1. Create `packages/<name>/` with `package.json`
   (`name: "@repo/<name>"`, `exports: { ".": "./src/index.ts" }`,
   `type: "module"`, `private: true`) and a `tsconfig.json` extending
   `@repo/typescript-config`.
2. Expose everything through a **single `src/index.ts`** entry; no deep
   imports across package boundaries. The public `@repo/env/review` entry
   lets the evaluation CLI load only review settings.
3. Internal packages are consumed as TypeScript source (JIT) — no build
   step needed. Depend on siblings with `"workspace:*"`.
4. Rules: packages never import from apps. `shared` imports nothing
   internal. `db` must not read `process.env`.

## Notes and current scope

- The `users` module is retained as an unmounted reference for the backend
  pattern. Better Auth owns the application identity tables.
- Run the database-backed P1 tests with a migrated, isolated database using
  `KENZAR_TEST_DATABASE_URL=<url> pnpm --filter @repo/api test`.
- Lint/format use **oxlint + oxfmt** (not ESLint/Prettier). Hand-authored
  spec documents (`docs/`, `AGENTS.md`) and generated files
  (`packages/db/drizzle/`) are excluded from formatting via
  `.prettierignore` (which oxfmt reads).

### MeshAPI setup for P2 analysis

Set the following in the root `.env` and restart the API. Choose a MeshAPI model that supports forced function calling.

```dotenv
OPENAI_API_KEY=your_meshapi_key
OPENAI_BASE_URL=https://api.meshapi.ai/v1
REVIEW_MODEL=openai/gpt-4o-mini
REVIEW_API_MODE=chat
```

`OPENAI_API_KEY` is the key passed to the OpenAI-compatible adapter. With the URL above, the adapter sends review requests to MeshAPI. A configured base URL defaults to `chat`. With no base URL, the previous direct OpenAI setup defaults to `responses`. The base URL ends at the API prefix, and the adapter adds the request path. Optional settings include `REVIEW_MAX_OUTPUT_TOKENS`, `REVIEW_TIMEOUT_MS`, and `REVIEW_TOKEN_BUDGET`.

### Run the P3 baseline evaluation

With the review model configured, run:

```bash
pnpm eval --mode baseline
```

The command reviews saved diffs and writes local JSON and Markdown reports. It can run without PostgreSQL or GitHub credentials. See the [case set, scoring rules, and recorded baseline](evals/README.md).
