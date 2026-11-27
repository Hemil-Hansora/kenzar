# GitHub Integration

## 1. Integration model

Use a GitHub App accessed through Octokit. The initial product is owner-focused: a logged-in owner installs the App on selected repositories. Always authorize through the link from the Better Auth user to the GitHub App installation and repository.

GitHub OAuth login and GitHub App installation are separate flows:

- OAuth establishes the user's identity for the dashboard.
- The GitHub App installation grants repository permissions to the backend.
- The setup URL checks state bound to the dashboard session. A separate GitHub App OAuth callback uses PKCE and a short-lived in-memory user token to verify that the selected installation belongs to this App and that the GitHub identity matches the dashboard account. Personal installations must belong to that account. Organization repositories require explicit administrator access. The callback persists the linked installation and verified repository selection in one transaction.
- If GitHub already has an installation, the dashboard can start authorization directly. The callback links the single installation returned for the verified GitHub user. If GitHub returns several, the owner selects one through the install flow.

Do not store installation access tokens. Mint short-lived tokens when a backend operation needs one and cache only in memory for their remaining lifetime.

## 2. Minimum permissions

Start with least privilege and audit permissions against every Octokit call before creating the production App configuration.

| Permission    | MVP access     | Why                                                                                                                 |
| ------------- | -------------- | ------------------------------------------------------------------------------------------------------------------- |
| Metadata      | Read           | Read repository and installation metadata                                                                           |
| Contents      | Read           | Fetch Git trees and source files at pinned SHAs                                                                     |
| Pull requests | Read and write | Read PR metadata/diffs and publish review comments                                                                  |
| Checks        | Read and write | Create/update the `AI PR Review` Check Run                                                                          |
| Issues        | None initially | Only needed if a later phase enables `/review` issue-comment commands; review comments use Pull Requests permission |

Do not request write access to Contents. The App does not push commits, change branches, or edit source in MVP. Do not request broad permissions for hypothetical future features.

## 3. Webhook event subscriptions

Subscribe only to events consumed by the current implementation.

| Event/action                                     | Behavior                                                                                                                    |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| `installation.created`                           | Link installation through the authenticated install callback, upsert metadata, sync selected repositories, enqueue indexing |
| `installation.suspend` / `unsuspend` / `deleted` | Update installation status; stop new work while suspended/deleted                                                           |
| `installation_repositories.added`                | Upsert repository metadata, create settings defaults, enqueue index. Organization additions by other users require a fresh owner sync.                                                         |
| `installation_repositories.removed`              | Start disconnect handling for removed repositories                                                                          |
| `pull_request.opened`                            | If enabled, auto-review is on, and not draft, enqueue review                                                                |
| `pull_request.reopened`                          | Same checks; enqueue latest head                                                                                            |
| `pull_request.ready_for_review`                  | Enqueue review when the PR leaves draft state                                                                               |
| `pull_request.synchronize`                       | Debounce rapid pushes and enqueue latest head SHA                                                                           |
| `pull_request.closed`                            | Sync PR state; no new review                                                                                                |
| `push` to default branch                         | Enqueue a repository index generation                                                                                       |
| Other actions/events                             | Record minimal delivery metadata and ignore safely                                                                          |

Ignore webhook events authored by the App's own bot where applicable. The `/review` issue-comment command is deferred; when implemented, subscribe to `issue_comment.created`, validate PR context, and check that the commenter is an owner/member/collaborator allowed by the installation policy.

## 4. Webhook verification and idempotency

1. Read the raw request body bytes. Do not parse JSON first.
2. Compute HMAC-SHA256 using the webhook secret and compare to `X-Hub-Signature-256` using a constant-time comparison.
3. Reject missing/invalid signatures with `401`.
4. Read `X-GitHub-Delivery`, event name, action, installation ID, and repository ID.
5. In a transaction, claim the delivery ID in `webhook_deliveries` under a unique key.
6. If the delivery was processed or ignored, return `200` without enqueuing a duplicate effect.
7. Validate event/action against an allowlist and resolve the installation/repository from persisted ownership data.
8. Commit the delivery status, domain changes, and relevant outbox event in the same transaction. A transient failure rolls back the claim for redelivery.
9. Return promptly. No model call, tree traversal, embedding, or review work runs inside the webhook request.

Do not store full webhook payloads by default. Retain only fields needed for deduplication, routing, troubleshooting, and audit.

## 5. GitHub API client and token handling

- App private key and webhook secret are loaded from environment/secret storage only.
- Create an App JWT and mint installation tokens on demand using Octokit's supported App authentication.
- Keep tokens in memory only until shortly before expiry. Never persist them or return them to the browser.
- Scope all token use to the installation/repository that owns the current job.
- Handle GitHub rate limits and abuse detection with bounded retries and backoff. Do not retry permission failures indefinitely.
- Use conditional requests/ETags when beneficial, but never let an HTTP cache override a pinned SHA.
- Do not use arbitrary remote URLs supplied by repository files or the model.

## 6. Diff parsing and line eligibility

Implement and unit-test a dedicated `github/pull-requests/diff.ts` parser using the unified diff returned by `GET /repos/{owner}/{repo}/pulls/{pull_number}/files` (paginate all pages).

The diff reader checks the PR number and base repository ID and compares the webhook head SHA before loading patches. It checks base and head SHAs again after pagination. If GitHub's file limit or an incomplete response prevents a full file list, the reader reports that outcome. Patches with inconsistent hunk counts or file-level change totals are invalid for inline comments.

Parse hunk headers such as:

```text
@@ -oldStart,oldCount +newStart,newCount @@
```

Track old-side and new-side line counters correctly:

- Context line: increment both counters.
- Added line (`+`): increment new counter and record it as an added/changed right-side line.
- Deleted line (`-`): increment old counter only.
- `\ No newline at end of file`: metadata, not a source line.

For each file retain:

- Valid right-side line set for GitHub diff position validation.
- Added/changed right-side line set used by reviewer candidate validation.
- Hunk boundaries and patch text.
- Rename/add/delete metadata and whether a patch is available.

A candidate's inline line must be an eligible right-side changed line for the pinned review head SHA. Keep `line`/`side: RIGHT` and any `start_line`/`end_line` range inside one hunk. Never move an invalid model line to a nearby line. Files with no usable patch are recorded with a coverage reason; they are not silently treated as reviewed.

Test multiple hunks, added/deleted/renamed files, context lines, CRLF, no-final-newline marker, binary files, empty patches, and large patches.

## 7. Review comments and suggestions

Publish one GitHub pull-request review when possible:

- Endpoint: `POST /repos/{owner}/{repo}/pulls/{pull_number}/reviews`.
- Set `commit_id` to the review's pinned `head_sha`.
- Use `event: COMMENT` for non-approving inline review comments.
- Include validated inline comments and the deterministic summary/coverage block.

Each comment should include a stable hidden fingerprint marker, for example:

```html
<!-- ai-pr-reviewer:fingerprint=<stable-fingerprint> -->
```

Before retrying or re-running publication, inspect existing review comments for the marker and suppress duplicates. Also use persisted `github_comment_id` values where present.

P2 signs fingerprints with the server secret and scopes them to the repository and PR. A separate signed marker in the review body identifies the review request, including reviews containing only a coverage summary. Store the publication claim and summary before attempting the write. When a response is uncertain, reconcile the marker through GitHub's reviews endpoint. If the marker remains absent after retries, leave the review unconfirmed for investigation. The create-review endpoint accepts a pinned target commit but provides no atomic condition on the PR's current head, so the PR read immediately before the POST and the pinned commit ID are separate safeguards.

Suggestion blocks are emitted only when:

- A replacement suggestion exists and passed patch validation.
- The commented line range is valid and within one diff hunk.
- The finding meets verification/publication policy.
- The replacement is limited to the exact commented range.

If GitHub returns `422` with explicit comment indices, drop the identified comments, record the rejection, and retry the remaining batch at most once after rechecking the PR. Mention dropped comments in the summary. An unindexed `422` is recorded as a publication failure. Do not retry the entire review indefinitely.

## 8. Check Run behavior

Create a Check Run named **AI PR Review** with `in_progress` at review start. Complete it using the deterministic assessment mapping defined in `REVIEW_ENGINE.md`:

| Assessment/status     | Check conclusion |
| --------------------- | ---------------- |
| `blocked`             | `failure`        |
| `changes_recommended` | `neutral`        |
| `inconclusive`        | `neutral`        |
| `approved`            | `success`        |
| `superseded`          | `cancelled`      |

The P2 workflow records a database reservation before creating the check. The GitHub request uses the local review ID as its external ID. If the response is lost, retry looks for the same ID on the pinned commit under the configured GitHub App. Check creation does not repeat an uncertain write. The completion step updates the existing check by its persisted ID. P2 emits neutral for completed diff-only reviews and cancelled for stale snapshots. The success mapping remains available for an approved assessment.

Include exact reviewed commit SHA, concise summary, coverage, and dashboard link where one exists. A Check Run alone does not block merging: branch protection or a ruleset must require this check. State this clearly in the dashboard.

Before publishing comments or completing the Check Run:

1. Fetch the PR's current head SHA from GitHub.
2. Compare it with the review's pinned `head_sha`.
3. If changed, set review to `superseded`, complete/cancel the old Check Run as appropriate, and publish no comments.

## 9. Manual review and deferred `/review` command

The dashboard manual-review route creates a review row and outbox event, then returns the queued review ID immediately.

A future `/review` comment trigger must:

- Be enabled only after the required Issues permission is added.
- Accept only PR issue comments, not ordinary issue comments.
- Require the commenter to be an allowed repository collaborator/member/owner.
- Ignore the App's own bot comments and duplicate deliveries.
- Bypass automatic push debounce but still use current head SHA and idempotency protections.

## 10. Integration test checklist

- Invalid webhook signature → `401`, no domain mutation.
- Duplicate `X-GitHub-Delivery` → `200`, no duplicate outbox event.
- Unsupported event/action → delivery recorded as ignored.
- Installation/repository removal disables new work.
- Rapid synchronize events wait 10 seconds, then intake stops stale heads before fetching file diffs.
- Diff parser maps right-side lines correctly across multiple hunks.
- A stale review never posts inline comments.
- Repeated publication does not duplicate comments.
- A `422` comment error does not cause valid comments to be lost or infinitely retried.
- Check Run conclusion matches deterministic assessment.
