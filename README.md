# Kenzar — AI PR Reviewer

A GitHub App that reviews pull requests with repository-aware context. This
repository currently contains the **API foundation**: a production-grade Hono
REST API in a pnpm + Turborepo monorepo, with a modular backend pattern
(DTO → routes → service → repository).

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
pnpm inngest:dev    # optional: Inngest dev server on http://localhost:8288
                    # (discovers the SDK automatically; UI shows the p0-noop fn)
```

### GitHub setup (P1)

Login and repository access are **two separate GitHub registrations**.

**1. GitHub OAuth App — dashboard login** (needed now)

1. Go to <https://github.com/settings/developers> → **New OAuth App**.
2. Application name: anything (e.g. `Kenzar Local`).
3. Homepage URL: `http://localhost:3001`
4. Authorization callback URL (exact): `http://localhost:3000/api/auth/callback/github`
5. After registering, copy the **Client ID** and **Generate a new client secret**.
6. Put both in the root `.env`:
   `GITHUB_CLIENT_ID=...` / `GITHUB_CLIENT_SECRET=...`, restart `pnpm dev`,
   open `http://localhost:3001`, and sign in.

**2. GitHub App — repository access** (needed for the install flow, next slice)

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
   Subscribe to events: **Pull request**, **Push**.
6. Where can this App be installed: `Only on this account` (recommended for
   a test app).
7. After creation: note the **App ID**, and **Generate a private key**
   (downloads a `.pem`) — these become `GITHUB_APP_ID` and
   `GITHUB_APP_PRIVATE_KEY` in `.env` when the install flow lands.
8. Use a dedicated test GitHub App and test repositories for development
   (`docs/ARCHITECTURE.md` §9).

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
| `pnpm dev`                          | run API in watch mode                            |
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
   imports across package boundaries.
3. Internal packages are consumed as TypeScript source (JIT) — no build
   step needed. Depend on siblings with `"workspace:*"`.
4. Rules: packages never import from apps. `shared` imports nothing
   internal. `db` must not read `process.env`.

## Notes and current scope

- The `users` module is a **reference module** exercising the pattern above.
  It is **not** the Better Auth identity table; when P1 (GitHub login) lands,
  Better Auth owns the real `user` table and this module is expected to be
  removed or repurposed.
- Lint/format use **oxlint + oxfmt** (not ESLint/Prettier). Hand-authored
  spec documents (`docs/`, `AGENTS.md`) and generated files
  (`packages/db/drizzle/`) are excluded from formatting via
  `.prettierignore` (which oxfmt reads).
- Remaining P0 roadmap items (see `docs/ROADMAP.md`): `apps/web` Next.js
  skeleton, a checked-in Docker Compose file for Postgres+pgvector, the
  Inngest dev-server hookup, and migrations for the real domain tables
  (installations, repositories, settings, webhook deliveries, outbox).
