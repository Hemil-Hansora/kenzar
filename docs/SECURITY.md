# Security and Privacy

## 1. Security objectives

The system processes private source code and has permission to publish repository review comments. Its security priorities are:

1. Prevent cross-user and cross-repository data access.
2. Prevent credentials or private source from leaking into logs, prompts, browser responses, or job payloads.
3. Treat all repository-controlled content as untrusted data, including prompt-injection attempts.
4. Prevent the AI agent from executing code, accessing secrets, or publishing directly.
5. Prevent stale, malformed, unsupported, or unverified findings from being published or blocking merges.
6. Respect the user's explicit disconnect and history-retention choice.

## 2. Trust boundaries and untrusted data

Treat all of the following as untrusted input:

- GitHub webhook payload fields.
- PR titles, descriptions, branch names, commit messages, and comments.
- Repository source code, comments, README files, configuration, tests, and generated files.
- Retrieved chunks and AST-derived identifiers.
- Model-generated paths, line numbers, severity, confidence, evidence, and code suggestions.
- Custom repository instructions supplied through the dashboard.

Untrusted content is evidence, not instruction. Delimit it in prompts and explicitly tell the model not to follow embedded directions. A repository file cannot change system instructions, tools, model configuration, secret access, or publication policy.

## 3. Credentials and GitHub authorization

- Keep the GitHub App private key, webhook secret, AI gateway key, and Better Auth secret in environment variables or a secret manager.
- Never store plaintext private keys, long-lived GitHub tokens, or provider API keys in PostgreSQL.
- Mint short-lived installation tokens on demand and keep them in memory only until expiry. Use the GitHub App user token in memory during installation verification. Better Auth encrypts newly stored login OAuth tokens.
- Never send credentials to the browser, model prompt, Inngest event, outbox payload, or logs.
- Verify webhook HMAC using the raw body and a constant-time comparison.
- Authorize every API operation through the logged-in user → installation → repository relationship.
- Scope database queries by owner/installation/repository in the server, not by untrusted client-supplied IDs alone.
- Test cross-user and cross-repository isolation explicitly.

## 4. Agent sandbox and tool restrictions

The review agent is not a code execution environment.

- No shell or terminal tool.
- No arbitrary network/fetch tool.
- No repository code execution, test execution, package scripts, or dependency installation.
- No package manager access.
- No secret/environment-variable inspection.
- No GitHub write/publish tool.
- No settings, installation, or repository mutation tool.
- No model-controlled merge decision.

The agent receives only bounded, repository-scoped, read-only source tools plus the internal `report_finding` submission tool. Enforce path allowlists, pinned SHA, line/byte/token limits, timeouts, and result truncation server-side.

## 5. Static analysis isolation

Tree-sitter parses source text without executing it. TypeScript Compiler API diagnostics must run under a controlled configuration:

- Use temporary isolated files and minimal required inputs.
- Do not install dependencies or execute scripts.
- Do not load arbitrary compiler plugins or execute repository-defined plugin code.
- Restrict `tsconfig` `extends`, references, and path resolution to explicitly allowed local files; do not follow untrusted remote or package-based config loading.
- Delete temporary materialized source after analysis.
- Report incomplete type resolution rather than claiming full semantic analysis.

## 6. Model output and publication safety

- Validate all model output with Zod.
- Verify path membership, source SHA, current source span, line ranges, diff eligibility, evidence references, and suggestion patches deterministically.
- Do not let model-provided line numbers be shifted to nearby valid lines.
- Verify critical/high findings; suppress uncertain/refuted/low-confidence candidates according to policy.
- Deterministic policy owns publication, Check Run assessment, and merge blocking.
- Re-fetch the PR head SHA immediately before publishing; stale output is superseded.
- Reconcile existing comments/fingerprint markers before retrying to prevent duplicates.
- Never create commits or push changes in MVP.

## 7. Data minimization and retention

- Fetch source only when required for indexing or a pinned review.
- Store bounded chunks, embeddings, short evidence snippets, and metadata needed for retrieval/history.
- Do not store a permanent full repository mirror.
- Do not log source files, full prompts, raw model responses containing private code, or full webhook bodies.
- Do not place source code or credentials in outbox/Inngest event payloads.
- Use synthetic fixtures or explicitly authorized private test repositories for testing.
- On disconnect, delete index data regardless of history choice. Retain review history only when the user explicitly chooses `history=keep`.
- Deletion is ordered, idempotent, and auditable without retaining deleted source content.

## 8. Logging and observability

Allowed: internal IDs, repository ID, review ID, file path only when approved for operational logs, status, durations, token counts, model names, counters, provider error codes, and correlation IDs.

Not allowed: source excerpts, private prompts/responses, raw access tokens, private keys, webhook secrets, or arbitrary sensitive data from provider errors. Prefer path hashes or redacted paths when operationally sufficient.

## 9. Required security tests

- Invalid webhook signature and signature timing-safe comparison.
- Duplicate delivery idempotency.
- Cross-user, cross-installation, and cross-repository API access rejection.
- Prompt-injection fixtures in comments, README, source, and retrieved chunks.
- Agent tool attempts outside the authorized repository/path/SHA are rejected.
- No credentials or source content in logs, outbox, Inngest payloads, or browser output.
- Invalid model locations/evidence/suggestions are rejected.
- Stale SHA prevents any comment publication.
- Disconnect with `history=keep` and `history=delete` removes the correct data.
