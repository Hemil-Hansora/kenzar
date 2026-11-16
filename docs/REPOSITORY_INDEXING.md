# Repository Indexing and Hybrid Retrieval

## 1. Goal and source of truth

Build a compact, versioned representation of a repository so a pull-request reviewer can retrieve relevant functions, types, callers, tests, and configuration without reading the entire repository into a prompt.

**GitHub content at a pinned commit SHA is authoritative.** Indexed content, AST metadata, and embeddings are caches used to locate context. Before using cached content as evidence, ensure it belongs to a compatible generation and source SHA. Fetch exact source from GitHub when freshness cannot be proven.

The index must report parse and coverage limitations honestly. Tree-sitter can recover from some syntax errors, but an error-recovered AST is not proof that a file was fully understood.

## 2. MVP scope

### Supported source extensions

`.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.cjs`.

### Useful non-source context

Index a bounded set of repository guidance and configuration where relevant:

- `package.json` (scripts and dependency metadata only; never execute scripts).
- `tsconfig*.json` (configuration content with safe parsing rules).
- README/CONTRIBUTING and repository instructions.
- CI workflow files and small build/tool configuration files.

Do not embed the entire repository indiscriminately. Non-code material uses bounded line-window chunks.

### Skip by default

`.git`, `node_modules`, `dist`, `build`, `.next`, `coverage`, caches, generated code, vendored dependencies, minified assets, lockfiles, binaries, images, and files larger than the configured per-file cap (initially about 200 KB). Apply total-file and total-byte limits per repository. Record skipped paths and reasons in generation metadata.

Do not clone repositories, download repository ZIP archives, run scripts, install dependencies, or execute code to build the index. Use Git Trees API and fetch source at exact Git blob/commit references.

## 3. Tree-sitter parser strategy

Use Tree-sitter with maintained TypeScript and JavaScript grammars. Parse the entire supported file into a syntax tree, then extract symbols/imports/chunks from the syntax tree. Do not use regular expressions as the primary parser or chunk-boundary detector.

The parser layer should expose only the capabilities the MVP needs:

- `parseSource(path, source, grammarVersion)` → parse tree and diagnostics.
- `extractFileMetadata(tree)` → imports, exports, language, parse status.
- `extractDeclarations(tree)` → declaration candidates with names, kinds, signatures, ranges, and parent relationships.
- `buildChunks(declarations, source, options)` → bounded chunks with exact source offsets and line ranges.

Pin compatible parser and grammar versions in the lockfile. Record parser and chunker versions in every index generation. Add fixture tests before upgrades because grammar node names and fields can change between releases.

### AST nodes to extract

Extract, where the grammar supports them:

- Function declarations and generator functions.
- Methods and constructors.
- Arrow/function expressions assigned to a stable variable or property.
- Classes, class fields, and class-level signatures.
- Interfaces, type aliases, enums, and relevant declarations.
- Imports, re-exports, exports, and module references.
- Basic call expressions and identifier references when they can be extracted reliably.

Record qualified names using the enclosing namespace/class/object context when available. Keep original source names; do not invent inferred names where the syntax provides none.

Tree-sitter extraction is syntactic. It does not prove TypeScript symbol resolution, overload binding, or type compatibility. Those are separate diagnostics/review concerns.

## 4. Chunking policy

The goal is to preserve semantic units while keeping retrieval chunks within a predictable token budget.

1. Prefer one chunk per function, method, constructor, interface, type alias, enum, or other meaningful declaration.
2. Keep a function/method intact when it is within the configured token budget (initial target: approximately 1,200 tokens).
3. If a function is oversized, split only at safe child statement/block boundaries. Retain the parent symbol name, signature, and enclosing context on every child chunk. Never split in the middle of a syntax node or statement.
4. For classes, create a class/header chunk containing the class declaration, fields, and relevant signatures; create separate chunks for substantial methods. Avoid duplicating the full class body in every method chunk.
5. Preserve interfaces and type declarations as whole chunks when possible; split very large declarations only at member boundaries.
6. Store remaining top-level executable code in a `module` chunk. Avoid a huge catch-all file chunk when declaration chunks exist.
7. If parsing fails or a file is not source code (README/config), use bounded line-window chunks (initial target: 60 lines with 10 lines overlap) and mark the chunk/file as fallback/limited.
8. Deduplicate overlapping ranges and avoid emitting both a declaration chunk and a full-file chunk containing the same source unless there is a documented retrieval benefit.

For every chunk store:

- Repository and generation IDs.
- File path, blob SHA, language.
- Chunk kind, symbol name, qualified name, signature (where known).
- 1-based start/end lines and source offsets.
- Exact bounded source content and content hash.
- Parser/chunker version metadata and extraction limitations.

Line/offset behavior must be fixture-tested for LF and CRLF, Unicode, comments, decorators, JSX, nested declarations, and files without a trailing newline.

## 5. Imports, references, and test relationships

Store normalized import specifiers at the file level. Extract exports and basic symbol/call metadata where syntax makes it reliable.

MVP relationship retrieval is intentionally lexical and approximate:

- `get_callers` may search exact identifiers and import references.
- `get_related_tests` may use filename conventions, import links, test directories, and lexical references.
- Results must describe their matching method as lexical/heuristic. The agent must read the returned source before claiming a semantic call relationship.

Do not create a full dependency graph, graph database, or normalized `symbols`/`dependencies` tables in MVP. Do not claim type-aware cross-file resolution from Tree-sitter alone.

## 6. Embeddings and keyword search

Use one configured OpenAI embedding model initially, through Vercel AI SDK. Default starting point: `text-embedding-3-small`, 1536 dimensions. Model and dimension must be configured and validated as a pair.

Embed a useful header with the code, not only the source text. For example:

```text
file: src/services/user.ts
symbol: UserService.create (method)
imports: ./db, ./hash, zod
kind: method

<source excerpt>
```

Batch embeddings (initial target around 64 chunks per batch), respect provider rate limits, and retry transient failures with bounded backoff. Skip embedding if the content hash and embedding configuration match an existing chunk being copied forward.

Hybrid retrieval combines:

1. PostgreSQL full-text search with symbol identifiers weighted above source body text.
2. pgvector semantic search.
3. Deterministic boosts for same directory, direct imports, symbol references, and related tests where evidence exists.

An initial configuration may fetch up to 20 vector and 20 keyword candidates, merge by reciprocal rank fusion (`k = 60`), deduplicate, and return at most 8 chunks. These are starting limits; tune them using retrieval evaluation, not intuition alone.

Never mix vectors from different dimensions or silently reuse embeddings after the embedding model/config changes. A changed embedding configuration requires a new generation and re-embedding.

## 7. Index generation lifecycle

A generation is an immutable candidate for a specific repository commit and parser/chunker/embedding configuration.

### Initial index

1. Resolve default branch name and commit SHA from GitHub.
2. Fetch the recursive Git tree. If the response is truncated, walk subtrees.
3. Filter file paths and enforce resource limits.
4. Fetch eligible contents at the exact commit/blob SHA.
5. Parse, extract, chunk, and embed.
6. Validate generation completeness and consistency.
7. Promote by atomically changing the repository's active-generation pointer.

### Incremental index

1. Compare the new Git tree with the active generation by path and blob SHA.
2. `changed` = new paths or paths whose blob SHA differs.
3. `removed` = old indexed paths absent from the new tree.
4. Copy unchanged file/chunk/embedding rows into the candidate generation. This avoids re-fetching and re-embedding unchanged files while keeping each generation complete and immutable.
5. Fetch, parse, chunk, and embed changed files only.
6. Do not include removed files in the candidate generation.
7. Process files in bounded batches (initial target around 20 per Inngest step).
8. Validate counts, uniqueness, path/SHA relationships, line ranges, and embedding dimensions.
9. Re-check the default branch head. Promote only if the candidate is still eligible under the generation policy.

If a run is interrupted, the candidate remains unpromoted and the previous generation stays active. A retry may resume idempotently or replace the failed candidate. Never expose a partial generation as current.

### Snapshot selection for pull requests

- Prefer a completed generation whose commit SHA exactly matches the PR base SHA.
- A prior generation may be used as a retrieval hint only when relevant file blob SHAs can be validated against the PR base tree. Otherwise fetch the needed content from GitHub.
- Always fetch changed PR files from GitHub at exact base/head SHAs for the review overlay. Never assume the PR's merge result is the head commit.
- Do not mutate the default-branch generation to represent a PR branch.
- Exclude PR-changed paths from repository-wide search where exact changed-file context is already provided.
- If no usable index is ready, the review can continue with exact diff/source tools, but must report reduced repository-context coverage.

## 8. PR-specific context and retrieval assembly

For each changed file, assemble context in this order:

1. Unified diff and exact changed lines with surrounding lines.
2. Full changed declaration/function from the exact head SHA.
3. Relevant base-side code for deletions or behavior comparisons.
4. Directly imported/referenced declarations and types.
5. Likely related tests.
6. Relevant configuration and repository instructions.
7. Hybrid search results from the compatible active/base generation.

Every excerpt is bounded and attributed with path, SHA, line range, and retrieval reason. Deduplicate overlapping excerpts. Apply per-source and per-file token budgets. Never represent an approximate lexical relation as a proven call graph edge.

## 9. Retrieval evaluation

Create labeled retrieval cases with a changed file/query and expected relevant chunks, including definitions, direct callers, types, and tests.

Track:

- Recall@5 and Recall@10.
- Precision@K and relevant-context ratio.
- Direct dependency/test retrieval hit rate.
- Cross-file context recall.
- Duplicate/overlapping chunk ratio.
- Retrieval latency and tokens consumed.

Embedding similarity alone is not evidence of useful retrieval. Retrieval quality is a release gate before relying on repository context for merge-blocking decisions.

## 10. Deferred indexing improvements

Do not implement in MVP unless measured evidence justifies the work:

- Content-addressed file-version storage shared across generations.
- A normalized symbol/dependency graph or graph database.
- Type-aware cross-file symbol resolution.
- Graph-based ranking and full feature-branch indexing.
- Additional language grammars.
- AST or dependency diagrams before P11.
