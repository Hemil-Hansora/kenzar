import { posix } from "node:path";
import type { readPullRequestDiff } from "../github/pull-requests/read-diff";

const MAX_FILES = 25;
const MAX_PATCH_LINES = 600;
const MAX_PATCH_BYTES = 200_000;
const excludedDirectories = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  ".next",
  "coverage",
  "vendor",
  "generated",
]);

type ReadyDiff = Extract<Awaited<ReturnType<typeof readPullRequestDiff>>, { status: "ready" }>;
type File = ReadyDiff["files"][number];

function exclusion(file: File, ignoredPaths: string[]) {
  const path = file.filename;
  const name = posix.basename(path);
  if (ignoredPaths.some((glob) => posix.matchesGlob(path, glob))) {
    return { reason: "ignored_path", incomplete: false };
  }
  if (
    path
      .split("/")
      .slice(0, -1)
      .some((part) => excludedDirectories.has(part)) ||
    /(?:\.generated|\.min)\.(?:jsx?|tsx?|mjs|cjs)$/i.test(name)
  ) {
    return { reason: "generated_or_vendored", incomplete: false };
  }
  if (
    /^(?:package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?)$/.test(
      name,
    )
  ) {
    return { reason: "lockfile", incomplete: false };
  }
  if (!/\.(?:jsx?|tsx?|mjs|cjs)$/i.test(name)) {
    return { reason: "unsupported_file", incomplete: false };
  }
  if (file.diff.status !== "parsed") {
    return { reason: "no_patch", incomplete: true };
  }
  if (
    Buffer.byteLength(file.diff.patch) > MAX_PATCH_BYTES ||
    file.diff.patch.trimEnd().split("\n").length > MAX_PATCH_LINES
  ) {
    return { reason: "patch_too_large", incomplete: true };
  }
}

export function planFiles(files: readonly File[], ignoredPaths: string[]) {
  const prioritized = files.toSorted(
    (a, b) =>
      b.additions + b.deletions - (a.additions + a.deletions) ||
      a.filename.localeCompare(b.filename, "en"),
  );
  let eligible = 0;
  return prioritized.map((file) => {
    let skip = exclusion(file, ignoredPaths);
    if (!skip && eligible++ >= MAX_FILES) skip = { reason: "pr_too_large", incomplete: true };
    return {
      filePath: file.filename,
      status: skip ? "skipped" : "queued",
      skipReason: skip?.reason ?? null,
      headBlobSha: file.status === "removed" ? null : file.sha,
      baseBlobSha: file.status === "removed" ? file.sha : null,
      contextManifest: {
        mode: "baseline",
        changeType: file.status,
        page: file.page,
        previousPath: file.previous_filename,
        additions: file.additions,
        deletions: file.deletions,
        coverageIncomplete: skip?.incomplete ?? false,
      },
    };
  });
}
