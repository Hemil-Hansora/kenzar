# Product Specification

## 1. Vision

Build a GitHub App that reviews pull requests like a careful senior engineer: it understands changed code in the context of its repository, reports actionable and evidenced defects, makes review coverage transparent, and can gate merges on verified critical findings. A dashboard exposes connected repositories, indexing status, review history, findings, and repository settings.

Optimize for **precision and trust, not comment volume**.

## 2. Initial user and ownership model

The first release is for one application owner. That owner signs in with GitHub and installs the GitHub App on selected repositories. The schema retains an owner relationship from a user to each GitHub installation so repository access is always checked, but the MVP does not include workspaces, teams, invitations, billing, or organization administration.

Organization installations may be used only where the GitHub account has granted the app access and the logged-in owner is linked to that installation.

## 3. Fixed product and technology decisions

| Area               | Decision                                                                                                      |
| ------------------ | ------------------------------------------------------------------------------------------------------------- |
| Stack              | TypeScript, Hono + Node.js, Inngest, Turborepo (`web`, `api`, shared packages)                                |
| Dashboard          | Next.js App Router, Tailwind, shadcn/ui, TanStack Query; REST with shared Zod contracts                       |
| Authentication     | Better Auth with GitHub OAuth login                                                                           |
| GitHub integration | GitHub App and Octokit; GitHub login and App installation are separate flows                                  |
| Review agent       | One bounded tool-using agent, invoked for each eligible changed file                                          |
| Parser             | Tree-sitter TypeScript/JavaScript grammars                                                                    |
| Static diagnostics | TypeScript Compiler API plus a small catalog of Tree-sitter AST rules                                         |
| Database           | PostgreSQL + pgvector, Drizzle ORM                                                                            |
| Background work    | Inngest, backed by a transactional outbox                                                                     |
| AI provider        | Vercel AI SDK OpenAI adapter with a configurable OpenAI-compatible gateway                                               |
| Languages          | TypeScript and JavaScript only in MVP                                                                         |
| Index strategy     | Immutable, versioned index generations; incremental work by file blob SHA; atomic active-generation promotion |
| Finding lifecycle  | `open`, `resolved`, `reopened`, `dismissed`, across review occurrences                                        |
| Merge gating       | GitHub Checks API; only verified critical findings may block by default                                       |
| Settings           | Stored in PostgreSQL and managed in the dashboard; no repository config file in MVP                           |
| Assessment         | Deterministic: `approved`, `changes_recommended`, `blocked`, `inconclusive`                                   |
| Diagrams           | Deferred until P11, after the core review flow is reliable                                                    |
| Deployment         | Local development first; private pilot after hardening; no public multi-tenant SaaS scope in MVP              |

## 4. Users and primary workflow

1. The owner signs in through GitHub OAuth.
2. The owner installs the GitHub App and selects repositories.
3. The default branch is indexed at a pinned commit SHA.
4. A pull request is opened, reopened, marked ready, updated, or manually submitted for review.
5. A review is pinned to exact base and head SHAs and captures a versioned settings snapshot.
6. Eligible changed files are analyzed using the diff, exact source, static diagnostics, AST-derived context, and hybrid retrieval.
7. Candidate findings are schema-validated, location-validated, selectively verified, and reconciled with prior findings.
8. Deterministic policy computes publication decisions, review assessment, and the Check Run conclusion.
9. The service re-checks the current PR head SHA and publishes only if the review is still current.
10. The owner inspects the result in GitHub or the dashboard, dismisses findings, requests an explanation or regenerated fix, and adjusts future repository settings.

## 5. Review triggers

- Automatic review on `pull_request` actions `opened`, `reopened`, `ready_for_review`, and `synchronize`, when repository auto-review is enabled. Draft pull requests are skipped until ready.
- PR updates wait 10 seconds before intake. Each update then checks GitHub and proceeds only if its head SHA is still current.
- Manual review from the dashboard is supported in the main review slice.
- Re-reviewing the same SHA is allowed and creates a distinct review record; request-level idempotency prevents the same event from enqueuing duplicate work.
- A `/review` issue-comment command is deferred until the finding-actions / integration phase. It requires the additional Issues permission and author validation.

## 6. MVP review output

Every completed review contains:

- A concise PR summary. The model may write prose, but code supplies the coverage block and assessment.
- Assessment and merge recommendation, computed deterministically.
- Inline comments for policy-approved findings, with severity, category, evidence, and an optional validated GitHub suggestion block.
- A GitHub Check Run named `AI PR Review`.
- Coverage by file: reviewed, skipped with reason, or failed.
- Statistics: model names, token counts, tool steps, duration, estimated cost, verification outcomes, and publication counts.

The dashboard shows the same persisted outcome; it must not invent coverage or infer an assessment from the number of comments.

P2 intake queues at most 25 eligible files per review, ordered by changed-line count. Patches over 600 lines or 200,000 bytes are recorded as incomplete coverage. The intake worker allows up to three concurrent requests globally and serializes requests for the same repository and PR. Baseline analysis processes files sequentially, stops starting new files once metered usage reaches the configured 400,000-token budget, and defaults to 2,000 output tokens and a 20-second deadline per model call.

P2 reviews only the diff. A P2 result with zero publishable findings records an inconclusive assessment and a neutral Check Run, even if all eligible files were reviewed.

## 7. Finding categories and severity

Enabled categories are configurable per repository:

- `bug` — incorrect behavior, correctness/type errors, broken assumptions, regressions.
- `security` — exploitable weaknesses and unsafe trust boundaries.
- `performance` — material complexity, resource, or latency defects.
- `maintainability` — only actionable design issues likely to cause a concrete defect or substantial engineering cost; avoid subjective style comments.
- `testing` — material test gaps or broken/incorrect tests tied to changed behavior.

Severity values: `low`, `medium`, `high`, `critical`. Severity describes impact, not model confidence. Confidence is a separate heuristic score from 0 to 1 and is not a calibrated probability until measured against labeled examples.

## 8. Repository settings

Settings are per repository and versioned. Each review stores a complete effective-settings snapshot so later changes do not reinterpret historical reviews.

| Setting                     | Default / rule                              |
| --------------------------- | ------------------------------------------- |
| Enabled categories          | All five categories                         |
| Minimum publish severity    | `medium`                                    |
| Merge-blocking severity     | `critical`                                  |
| High confidence threshold   | `0.85`                                      |
| Medium confidence threshold | `0.70`                                      |
| Auto-review                 | Enabled                                     |
| Ignored paths               | Empty glob list                             |
| Custom instructions         | Optional, length-limited text               |
| Version                     | Increment on every accepted settings update |

Validate `0 ≤ confidence_medium ≤ confidence_high ≤ 1`. Repository instructions are untrusted user-provided context; they may configure review focus but may never override system safety rules or publication policy.

## 9. Dashboard scope

1. **Overview:** repositories, recent reviews, and open findings by severity.
2. **Repositories:** connected repositories, enable/disable, active index generation, freshness/errors, reindex, disconnect.
3. **Pull requests:** PR list per repository with latest assessment.
4. **Review history/detail:** status, exact SHAs, assessment, summary, file coverage, findings, stats, and retry action.
5. **Finding detail:** lifecycle, prior occurrences, evidence, suggestion, verification note, dismissal, explanation, regenerated-fix result, and feedback.
6. **Settings:** per-repository categories, thresholds, ignored paths, auto-review, and custom instructions.
7. **Diagrams:** optional tab added only in P11.

The frontend is a presentation layer. Every route and API request must enforce authorization on the server.

## 10. Finding actions

- **Dismiss:** records actor, reason, and timestamp; triggers a deterministic reassessment and Check Run update.
- **Explain:** asynchronous request evaluated against the occurrence's pinned source context; result appears in the dashboard.
- **Regenerate fix:** asynchronous request; returned replacement must pass the same source-range and patch validation as an original suggestion. It is not automatically posted or committed.
- **Feedback:** `false_positive`, `helpful`, `not_helpful`, or `other`, optionally with a comment.

A dismissed finding remains dismissed if rediscovered. Restoring dismissed findings from the UI is out of MVP.

## 11. Non-goals and explicit exclusions

- Multiple specialist agents, agent-to-agent delegation, or a multi-agent swarm.
- A separate all-pairs cross-file analysis stage. The single agent may request relevant cross-file context through read-only tools.
- Languages other than TypeScript and JavaScript.
- Running repository code, tests, package scripts, shell commands, or dependency installation.
- Automatic commits, pushes, branch changes, or autonomous remediation.
- Microservices, Kubernetes, a separate worker service, or a custom workflow engine.
- Workspace/team administration, billing, or public multi-tenant SaaS features.
- Documentation-only review, a custom static-rule marketplace, graph database, normalized symbol graph, or finding relationship graph.
- Diagrams before P11.
- `/review` comment command before the integration phase explicitly enables it.
- Repository-defined configuration files that can expand privileges or override service policy.

## 12. Quality requirements and success measures

Build a labeled evaluation set before making quality claims. Track:

- Precision and recall by category and severity.
- Recall on cross-file / `needsContext` cases separately.
- False positives on clean PRs and verification rejection rate.
- Location validity, evidence traceability, and actionable finding rate.
- Retrieval Recall@K / Precision@K and relevant-test/dependency hit rate.
- Duplicate finding and duplicate comment rate.
- Coverage correctness, review completion, latency, tokens, and estimated cost per PR.
- Human dismissal and feedback rates.

Product targets are hypotheses until the evaluation set is representative. Required invariants are zero stale-SHA publications, no known duplicate comments under retries, and no `approved` result when coverage is incomplete.

## 13. MVP completion criteria

The private test installation can:

- Authenticate the owner, install the GitHub App, and list enabled repositories.
- Build and atomically promote a valid Tree-sitter index generation.
- Review a supported TypeScript/JavaScript PR from pinned base/head SHAs using hybrid repository context.
- Produce evidence-backed findings that pass schema, source, path, diff, and SHA validation.
- Verify critical/high findings and apply deterministic policy.
- Reconcile findings across commits without resolving findings from skipped or failed files.
- Publish correct inline comments and a Check Run without duplicates or stale output.
- Show file-level coverage, errors, findings, and settings in the dashboard.
- Pass the workflow tests and the baseline/retrieval/agent/agent+verify evaluation modes.
