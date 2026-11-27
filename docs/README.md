# AI PR Reviewer — Engineering Documentation

A GitHub App that reviews pull requests with repository-aware context. The product is designed around **precision, evidence, and safe publication**: it analyzes changed files using pinned source, Tree-sitter AST context, hybrid retrieval, deterministic static checks, and one bounded AI reviewer agent.

This folder is the canonical specification for the MVP. When implementation and documentation disagree, verify the intended behavior against the product decisions in `PRODUCT.md`, then update the affected documentation and code together.

## Read in this order

1. [`AGENTS.md`](AGENTS.md) — rules for AI coding agents and implementation discipline.
2. [`PRODUCT.md`](PRODUCT.md) — product scope, fixed decisions, requirements, and non-goals.
3. [`MERGE_DECISIONS.md`](MERGE_DECISIONS.md) — conflicts resolved while combining the source documents and defaults that require measurement.
4. [`ARCHITECTURE.md`](ARCHITECTURE.md) — system boundaries, flows, API surface, and runtime responsibilities.
5. [`DATABASE.md`](DATABASE.md) — persistence model, constraints, lifecycle, and deletion.
6. [`REPOSITORY_INDEXING.md`](REPOSITORY_INDEXING.md) — Tree-sitter parsing, immutable index generations, chunking, and retrieval.
7. [`REVIEW_ENGINE.md`](REVIEW_ENGINE.md) — review pipeline, agent tools, findings, verification, policy, and evaluation.
8. [`GITHUB_INTEGRATION.md`](GITHUB_INTEGRATION.md) — GitHub App permissions, webhooks, diff mapping, and publishing.
9. [`SECURITY.md`](SECURITY.md) — trust boundaries, threat controls, privacy, and deletion.
10. [`TESTING.md`](TESTING.md) — tests, evaluation dataset, metrics, and release gates.
11. [`ROADMAP.md`](ROADMAP.md) — dependency-ordered implementation phases and exit criteria.

## Locked baseline

| Area                | Decision                                                                            |
| ------------------- | ----------------------------------------------------------------------------------- |
| Runtime             | TypeScript strict, Node.js LTS, pnpm, Turborepo                                     |
| Frontend            | Next.js App Router, Tailwind CSS, shadcn/ui, TanStack Query                         |
| Backend             | Hono REST API, webhook endpoint, and Inngest functions                              |
| Authentication      | Better Auth with GitHub OAuth login                                                 |
| GitHub access       | GitHub App + Octokit; short-lived installation tokens                               |
| Database            | PostgreSQL + pgvector, Drizzle ORM, drizzle-kit                                     |
| Durable work        | Inngest + a transactional outbox in PostgreSQL                                      |
| AI                  | Vercel AI SDK OpenAI adapter for chat/tool calls and embeddings                               |
| Parsing             | Tree-sitter for TypeScript/JavaScript ASTs; TypeScript Compiler API for diagnostics |
| Validation          | Zod for external input and every model output                                       |
| Tests               | Vitest; local PostgreSQL integration tests                                          |
| Architecture        | Modular monolith; no microservices, Kubernetes, or separate worker service in MVP   |
| Review model        | One orchestrator and one tool-using reviewer agent; analysis is per changed file    |
| Index               | Immutable index generations; only a complete, current generation becomes active     |
| Supported languages | TypeScript and JavaScript initially                                                 |

## Product principles

- The pull request is the review unit; each eligible changed file is the AI analysis unit.
- GitHub content at an exact commit SHA is authoritative. The index is a retrieval cache, never the source of truth.
- The agent may inspect repository context through bounded read-only tools; it cannot execute code or publish comments.
- Deterministic code validates evidence, reconciles findings, decides publication, computes assessment, and controls merge blocking.
- Incomplete coverage is visible and cannot be called `approved`.
- A critical finding can block only after verification and only when the deterministic policy permits it.
- Build vertical slices and prove quality with an evaluation set before expanding scope.

## Build rule

Do not ask a coding agent to implement the whole product in one pass. Give it `AGENTS.md` and one roadmap phase at a time. Every phase must include input validation, authorization, failure/retry behavior, tests, migrations where applicable, and documentation updates. See `ROADMAP.md`.
