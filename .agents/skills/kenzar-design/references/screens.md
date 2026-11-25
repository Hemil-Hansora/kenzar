# Screen patterns

## Marketing
Minimal technical SaaS. Kenzar wordmark, restrained nav, one primary CTA, concise hero, actual product UI preview, capability sections and factual footer. Editorial display type but no ornamental gradients, fake logos, invented testimonials or inflated numbers. Annotations may demonstrate a real review.

## Dashboard
Header + connect repository action. Flat metric strip: AI reviews, PRs, open findings, connected repositories. Define period and scope; distinguish PRs from multiple review runs. Show review activity chart, outcomes breakdown and recent PR/review tables. Include meaningful time filters and drill-down when supported. Zero-data state points to repository connection, no fabricated graph.

## Pull requests
Search, repository/status filters, PR title/number, branch, author, update time, review status, findings. Clicking a row opens corresponding PR. Preserve filters on return. Clearly distinguish GitHub PR state from Kenzar review outcome.

## AI reviews / history
Review runs with repository, PR, trigger, status, duration, findings, timestamp. Pending/running/completed/failed/canceled where supported. Retry action only if available; avoid duplicate runs. Detail page displays exact reviewed commit and outcome, not current branch by assumption.

## Review detail
Header with repository/PR, reviewed commit, summary, review state, changed files and findings counts. Three-pane files/diff/findings. File and finding selection synchronized; line anchors and +/- indicators; suggested fix with before/after and explanation. Resolve/dismiss/reopen only if supported, capture dismiss reason if required. AI advice is not approval authority. Show stale review state when commit changes, and partial/failed review clearly.

## Repositories / connect
Searchable repository list or table, owner/name, visibility, indexing status, review configuration, last activity and manage action. Connect dialog handles authorization, selection, loading, permission errors, duplicates and no repositories. Do not show secrets. Indexing and connection are separate states.

## Manage repository
Centered management wrapper (1120px cap). General, review rules, indexing, integrations and disconnect sections as applicable. Show effective configuration and inherited settings; clearly identify unsaved changes. Confirm disconnect, explain actual data-retention behavior from backend contract.

## Repository chat
Repository selector, conversation list, new chat, messages, centered composer. Grounded answers show source cards with repository path, line range, reviewed revision and excerpt; source click opens real code context. Provide streaming/loading, stop or retry where available, failure state and unavailable context indication. No fake citations or generic chatbot landing layout. Code snippets copyable; user message restrained; assistant answer plain readable text. Keyboard composer behavior documented and accessible.

## Settings
Centered content across available main width with 1120px cap. Tabs: profile, workspace, review preferences, notifications, usage; include billing/integrations only if implemented. Section headings and concise descriptions; settings rows aligned label left/control right; grouped forms, clear save/cancel and error feedback; danger zone separated. Avoid overly narrow forms and excessive blank space. On mobile stack fields.

## Other pages and new features
Auth/onboarding: simple focused form and repository connection path. Usage/billing: factual limits and usage table; no fake plan pricing. Integrations: list, connection status, permissions and disconnect confirmation. Notifications: list with read/unread and timestamps. Apply shell and existing tokens to all future pages, choose layout by task and avoid making separate design systems.
