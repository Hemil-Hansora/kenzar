# Consolidation and Architecture Decisions

This file records the key conflicts resolved while combining the two source documentation sets. The purpose is to prevent the old alternatives from reappearing as competing implementation instructions.

## 1. Decision log

| Topic                    | Earlier alternatives                                                                     | Canonical decision                                                                                                     | Reason / implementation consequence                                                                                                                              |
| ------------------------ | ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Index lifecycle          | One mutable live index vs immutable commit snapshots                                     | Immutable, versioned index generations with an active-generation pointer                                               | A failed or partial index cannot replace a working index. A candidate generation is promoted atomically only when complete and current.                          |
| Index updates            | Mutable per-file update vs copying a snapshot                                            | Build a complete candidate generation; copy unchanged file/chunk/embedding records and reprocess changed blob SHAs     | Preserves snapshot correctness while avoiding unnecessary embedding calls. Storage duplication is accepted for MVP.                                              |
| Parser                   | `ts-morph` / TypeScript AST as primary parser vs Tree-sitter                             | Tree-sitter is the primary parser for syntax, AST extraction, symbol/import metadata, chunking, and custom AST queries | Matches the selected parser decision and gives a consistent TS/JS syntax layer. Do not introduce a second general parser abstraction.                            |
| Type diagnostics         | Parser-only analysis vs TypeScript compiler diagnostics                                  | Keep Tree-sitter for AST work and TypeScript Compiler API for bounded diagnostics                                      | These tools serve different purposes. Compiler resolution is controlled and may be partial; it never executes repository code.                                   |
| Database workflow detail | Aggregate `reviews.coverage`/`reviews.stats` only vs separate file-task/model-run tables | Keep `review_file_tasks` and `ai_runs`; also keep aggregate coverage/stats JSON on `reviews`                           | Detailed rows support retries, auditability, coverage correctness, and cost tracing. Aggregates make dashboard reads simpler and are derived, not authoritative. |
| Agent architecture       | One comprehensive agent vs specialist agents                                             | One orchestrator and one bounded tool-using agent per eligible file                                                    | Keeps reasoning and policy simple, measurable, and safer. No agent swarm in MVP.                                                                                 |
| Cross-file reasoning     | Separate cross-file stage vs agent tools                                                 | No all-pairs cross-file stage; retrieve direct callers, imports, types, and tests on demand with read-only tools       | Lower complexity and cost. Lexical relationships must be described as approximate.                                                                               |
| Review lifecycle         | AI output decides readiness vs deterministic policy                                      | Deterministic validation, reconciliation, publication, assessment, and merge policy                                    | The model cannot approve its own findings or block a merge.                                                                                                      |
| Baseline sequence        | Index-first architecture vs diff-only baseline first                                     | Build a diff-only baseline and evaluation harness before indexing/agent complexity                                     | Makes the value of retrieval and agent tools measurable against a known baseline.                                                                                |
| `/review` command        | Immediate MVP webhook feature vs deferred integration                                    | Dashboard manual review first; `/review` comment command deferred to P8                                                | Avoids extra Issues permission and collaborator-command security work before the core loop is stable.                                                            |
| Data retention           | Delete all history by default vs keep/delete choice                                      | Always delete repository source index on disconnect; user explicitly chooses keep or delete review history             | Separates private source retention from review history and makes deletion behavior user-controlled.                                                              |
| Diagrams                 | Core review output vs deferred visualization                                             | Two optional evidence-backed diagram types in P11 only                                                                 | Diagrams must not delay core correctness and never affect review assessment.                                                                                     |
| Human merge override     | Dedicated override table vs GitHub-native branch-protection bypass                       | Use GitHub branch-protection/ruleset bypass; no separate override table in MVP                                         | Keeps merge authority in GitHub and avoids creating a second policy/audit state machine.                                                                         |

## 2. Canonical stack

- TypeScript strict, Node.js LTS, pnpm, Turborepo.
- Next.js App Router, Tailwind, shadcn/ui, TanStack Query.
- Hono API, Better Auth, Inngest.
- GitHub App + Octokit.
- PostgreSQL + pgvector, Drizzle ORM, drizzle-kit.
- Vercel AI SDK OpenAI adapter for model calls and embeddings, with an environment-configured OpenAI-compatible gateway.
- Tree-sitter TS/JS grammars for AST extraction and custom AST rules.
- TypeScript Compiler API for controlled diagnostics.
- Zod and Vitest.

## 3. Defaults that require measurement

The documents use these initial defaults to make implementation concrete. They are not claims of optimality and should be tuned only after tests/evaluation:

- Embedding model: `text-embedding-3-small`, 1536 dimensions.
- High confidence threshold: `0.85`; medium: `0.70`.
- Per-file agent step cap: 8.
- Per-review file concurrency: 3.
- Eligible PR files: 25 initially.
- Maximum 5 accepted findings per file and 15 inline comments per review.
- Context retrieval: up to 20 vector and 20 keyword candidates, RRF `k=60`, final top 8.
- Function chunk target: about 1,200 tokens; fallback windows about 60 lines with 10-line overlap.
- Initial per-review token budget: 400,000 tokens.

Record any changed default in `PRODUCT.md`, the relevant implementation document, and regression tests.

## 4. Authority and change process

`PRODUCT.md` contains owner-approved product decisions. `ARCHITECTURE.md`, `DATABASE.md`, `REPOSITORY_INDEXING.md`, `REVIEW_ENGINE.md`, and `GITHUB_INTEGRATION.md` explain how to implement those decisions. `ROADMAP.md` controls implementation order. `AGENTS.md` controls coding-agent behavior.

If a future implementation reveals a genuine conflict, do not silently preserve both designs. Ask the owner when a fixed product decision must change, update this decision log and all affected docs in the same change, and add tests for the new behavior.
