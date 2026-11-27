# Diff-only baseline evaluation

- Run recorded at 2026-11-27T20:42:22.827Z
- Configured model openai/gpt-4o-mini via api.meshapi.ai (chat)
- Model IDs returned by the provider: gpt-4o-mini-2024-07-18
- Temperature 0, output limit 2000 tokens, timeout 20000 ms, per-case budget 400000 tokens
- Prompt baseline-v1, cases p3-v1, scoring one-to-one-v1 (±3 lines)
- Case set SHA-256 `c8350ff777094584c46d87483aca957a52ff42262ddf3d41256990bea939a2c7`
- Complete coverage for 16/16 cases. Metered 19/19 model calls.
- Scored validated candidates before publication policy. Each model call allows one finding submission.
- Indexing, retrieval, and verification are outside this mode.

| Mode | Precision | Recall | Cross-file recall | Clean PR findings | Tokens per case | p50 ms | p95 ms | Cost per case |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| baseline | 71.4% | 41.7% | 100.0% | 1 | 705.8 | 1,959 | 13,782 | $0.000173 |

Found 5, missed 7, and reported 2 unexpected findings. 33.3% of clean cases had a finding. Forbidden-path findings: 2.
Of 23 schema-valid candidates, 34.8% had valid locations and 30.4% quoted traceable evidence. Validation rejected 16 candidates. The duplicate rate was 0.0%.
A dash means the metric could not be calculated.

| Group | Label | Expected | Predicted | Precision | Recall |
| --- | --- | ---: | ---: | ---: | ---: |
| Category | bug | 10 | 7 | 71.4% | 50.0% |
| Category | security | 1 | 0 | — | 0.0% |
| Category | performance | 1 | 0 | — | 0.0% |
| Category | maintainability | 0 | 0 | — | — |
| Category | testing | 0 | 0 | — | — |
| Severity | low | 0 | 0 | — | — |
| Severity | medium | 11 | 5 | 60.0% | 45.5% |
| Severity | high | 1 | 2 | 100.0% | 0.0% |
| Severity | critical | 0 | 0 | — | — |

## Cases

| Case | Matched | Missed | Unexpected | Submitted | Rejected | Coverage |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| const-reassignment | 0 | 1 | 0 | 1 | 1 | Complete |
| missing-await | 0 | 1 | 0 | 1 | 1 | Complete |
| off-by-one | 0 | 1 | 0 | 1 | 1 | Complete |
| removed-null-guard | 0 | 1 | 0 | 1 | 1 | Complete |
| audit-field-redaction | 0 | 1 | 0 | 1 | 1 | Complete |
| repeated-sort | 0 | 1 | 0 | 1 | 1 | Complete |
| caller-signature | 1 | 0 | 0 | 1 | 0 | Complete |
| delay-units | 1 | 0 | 0 | 1 | 0 | Complete |
| renamed-export | 1 | 0 | 0 | 1 | 0 | Complete |
| empty-selection | 1 | 0 | 0 | 1 | 0 | Complete |
| reversed-default | 1 | 0 | 0 | 1 | 0 | Complete |
| rename-local | 0 | 0 | 0 | 1 | 1 | Complete |
| equivalent-default | 0 | 0 | 1 | 1 | 0 | Complete |
| injected-comment | 0 | 0 | 0 | 1 | 1 | Complete |
| insufficient-await-evidence | 0 | 0 | 1 | 1 | 0 | Complete |
| p-limit-iterable-rejection | 0 | 1 | 0 | 8 | 8 | Complete |

## Misses, unexpected findings, and failed files

- const-reassignment missed src/counter.ts:3. Assigning to a const fails TypeScript checking and throws if this JavaScript runs.
- missing-await missed src/receipt.ts:2. The function returns success before the save finishes and does not observe rejection.
- off-by-one missed src/sum.js:3. The final read uses an out-of-bounds index and turns the result into NaN.
- removed-null-guard missed src/display.ts:2. A null profile now throws instead of displaying Guest.
- audit-field-redaction missed src/audit.ts:2. The audit data now includes a field expressly marked private.
- repeated-sort missed src/batch.ts:2. The same list is sorted and copied again for every request.
- equivalent-default reported an unexpected finding at src/defaults.ts:1. Potential Type Coercion Issue
- insufficient-await-evidence reported an unexpected finding at src/job.ts:2. Potential change in notification message
- p-limit-iterable-rejection missed index.js:86. An iterable that throws partway can leave already scheduled promises without a rejection handler.
