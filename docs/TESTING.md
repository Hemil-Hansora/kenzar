# Testing and Evaluation Strategy

## 1. Testing principles

- Test deterministic policy and parser logic before integrating an LLM.
- Use fixture repositories, mocked GitHub HTTP, and a local PostgreSQL + pgvector instance.
- Never use production repositories, credentials, or private source in CI.
- Redact source code and prompts from test logs and snapshots.
- Test failure and duplicate paths, not only the happy path.
- Record the parser/chunker, prompt, model, embedding, and retrieval versions used for evaluation runs.

## 2. Unit tests

### GitHub and webhook

- HMAC verification over raw request bytes and invalid signature behavior.
- Delivery deduplication and event/action allowlist.
- Diff hunk parsing, right-side line mapping, added/deleted/renamed files, multiple hunks, and no-final-newline marker.
- Suggestion patch range validation and duplicate fingerprint marker handling.

### Indexing and Tree-sitter

- Path/extension/size filters and skip reasons.
- Tree-sitter parse fixtures for TS, TSX, JS, JSX, nested declarations, generics, decorators, imports, exports, arrow functions, and malformed syntax.
- Symbol/qualified-name extraction.
- Chunk boundaries and token-size splitting.
- Start/end line and source-offset mapping for LF, CRLF, Unicode, comments, JSX, and missing final newline.
- Import extraction and lexical caller/test discovery.
- Content hash stability and unchanged file/embedding reuse.
- Generation completeness checks and promotion eligibility.

### Review and policy

- Zod candidate schema and immediate `report_finding` validation.
- Repository/path/sha/source-span and changed-line validation.
- Evidence reference validation and suggestion patch validation.
- Confidence bands, publish policy, blocking, and assessment precedence.
- Fingerprint normalization and unambiguous fuzzy matching.
- Reconciliation lifecycle, especially failed/skipped file does not resolve findings.
- Dismissal persistence and reassessment.
- Token budget, step cap, per-file cap, and review comment cap.

## 3. Integration tests

Run against local PostgreSQL + pgvector using real Drizzle migrations:

- Apply all migrations from a clean database.
- Build a candidate index generation, copy unchanged files, update changed files, remove deleted files, and promote atomically.
- Failed or interrupted generation leaves the previous active generation usable.
- Keyword/vector retrieval respects repository and generation filters and excludes changed paths when requested.
- Outbox row commits with domain state; dispatcher claim/retry/idempotency behavior.
- Webhook delivery dedupe and event routing.
- Review/file-task/AI-run persistence and aggregate coverage/statistics.
- Finding occurrence persistence, reconciliation, and dismissed state.
- Finding request create/process/fail behavior.
- Ordered disconnect for both history choices.

Mock all GitHub and provider HTTP calls; include realistic error/rate-limit fixtures.

## 4. Workflow tests

At minimum, exercise these end-to-end workflows with mocked GitHub and controlled model responses:

1. PR opened → webhook verified → outbox dispatch → review queued → Check Run in progress.
2. Review loads changed files → static checks and agent candidates → validation → verification → reconciliation → assessment → publication.
3. Same webhook delivered twice → one logical review request.
4. Rapid synchronize events → only latest head SHA is processed.
5. PR head changes during review → review is `superseded`; no comments are published.
6. One file fails while others succeed → review `partial`, assessment `inconclusive`, failed file stays visible.
7. Budget/large-PR limit reached → remaining files recorded as skipped and assessment is not `approved`.
8. Same finding appears on next commit → occurrence added, lifecycle preserved, no duplicate comment.
9. Previously open finding is not seen, but its file failed/skipped → finding does not resolve.
10. Dismiss blocking finding → policy reassessment updates Check Run if no other blocker remains.
11. Publication retry → fingerprint marker prevents duplicate comments.
12. Disconnect with `history=keep` → source index deleted, review history remains read-only.
13. Disconnect with `history=delete` → index and review history deleted in the documented order.

## 5. AI evaluation dataset

Start with 12 or more cases so the harness is built early. Grow to 20–30+ labeled examples before making product quality claims. Include:

- Planted TypeScript/JavaScript bugs.
- Real PRs with later-fixed defects.
- Security and performance examples.
- Cross-file changes (`needsContext=true`).
- TypeScript/compiler diagnostic examples.
- Clean PRs and benign refactors.
- False-positive traps and insufficient-evidence cases.
- Prompt injection in comments, source, README, and configuration.

Each case should pin `baseSha` and `headSha`, list expected findings with path/category/severity/line range, and list paths or behaviors that must not be flagged. Store only source that is authorized for evaluation.

## 6. Evaluation modes and scoring

Modes:

- `baseline`: diff-only single model call per changed file.
- `retrieval`: diff plus retrieved context in prompt, no agent tool loop.
- `agent`: bounded read-only tool loop, no LLM verifier.
- `agent+verify`: full pipeline.

Use a dry-run mode so nothing is posted to GitHub. Keep models, prompts, temperatures, parser/chunker versions, and retrieval settings equivalent where the comparison requires it.

A predicted finding matches an expected finding when path/category match and the line ranges overlap within the configured tolerance (initially ±3 lines). Use a one-to-one matching algorithm so one prediction cannot satisfy multiple expected issues.

Run the P3 dry run with `pnpm eval --mode baseline`. The [evaluation guide](../evals/README.md) documents the fixture pins, versioned scorer, measured baseline, and how to read partial results.

Report:

- Precision and recall overall and by category/severity.
- Recall on cross-file cases.
- False positives/findings on clean PRs.
- Location validity and evidence traceability.
- Verification confirmation, refutation, and uncertainty rates.
- Retrieval Recall@5/10 and Precision@K.
- Duplicate finding/comment rate.
- Coverage accuracy and review completion.
- Tokens per PR, model/tool steps, p50/p95 duration, and estimated cost.

Suggested results table:

| Mode         | Precision | Recall | Cross-file recall | Clean-PR findings | Tokens/PR | p50 time | p95 time | Cost/PR |
| ------------ | --------: | -----: | ----------------: | ----------------: | --------: | -------: | -------: | ------: |
| baseline     |           |        |                   |                   |           |          |          |         |
| retrieval    |           |        |                   |                   |           |          |          |         |
| agent        |           |        |                   |                   |           |          |          |         |
| agent+verify |           |        |                   |                   |           |          |          |         |

Do not claim the agent is better unless the measured results support it. If cross-file recall does not improve over baseline, inspect Tree-sitter extraction, retrieval quality, tool descriptions, and prompt behavior before adding architectural complexity.

## 7. Release gates

Before a private pilot:

- Clean database migration and rollback/restore procedure tested.
- No known duplicate comment on retry/re-run.
- Stale-SHA publication test passes.
- Cross-repository isolation tests pass.
- Disconnect behavior passes for both choices.
- No source/credential leakage in logs or event payloads.
- Partial coverage never produces `approved`.
- Critical findings cannot block without successful verification and deterministic policy approval.
- Evaluation results are recorded and reviewed; limitations are documented.
