import type { Octokit } from "@octokit/rest";
import { z } from "zod";
import { parseFilePatch } from "./diff";

const MAX_GITHUB_FILES = 3_000;
const PAGE_SIZE = 100;
const PR_READ_TIMEOUT_MS = 20_000;

const sha = z.string().regex(/^[a-f0-9]{40}$/i);
const pullRequestSchema = z.object({
  number: z.number().int().positive(),
  node_id: z.string().min(1),
  title: z.string(),
  user: z.object({ login: z.string() }).nullable(),
  html_url: z.url(),
  state: z.enum(["open", "closed"]),
  draft: z.boolean(),
  changed_files: z.number().int().nonnegative(),
  base: z.object({ sha, ref: z.string(), repo: z.object({ id: z.number().int().positive() }) }),
  head: z.object({ sha, ref: z.string() }),
});

const filePageSchema = z
  .array(
    z.object({
      filename: z.string().min(1),
      previous_filename: z.string().min(1).optional(),
      sha,
      status: z.enum(["added", "removed", "modified", "renamed", "copied", "changed", "unchanged"]),
      additions: z.number().int().nonnegative(),
      deletions: z.number().int().nonnegative(),
      patch: z.string().optional(),
    }),
  )
  .max(PAGE_SIZE);

export type PullRequestTarget = {
  owner: string;
  repo: string;
  githubRepositoryId: number;
  pullNumber: number;
  expectedHeadSha: string;
  expectedBaseSha?: string;
};

export async function readPullRequestMetadata(
  github: Pick<Octokit, "request">,
  target: PullRequestTarget,
  signal: AbortSignal,
) {
  const { data } = await github.request("GET /repos/{owner}/{repo}/pulls/{pull_number}", {
    owner: target.owner,
    repo: target.repo,
    pull_number: target.pullNumber,
    request: { signal },
  });
  const pr = pullRequestSchema.parse(data);
  if (pr.base.repo.id !== target.githubRepositoryId || pr.number !== target.pullNumber) {
    throw new Error("GitHub returned a pull request outside the requested repository.");
  }
  return pr;
}

/** Pass an Octokit authenticated for the owning App installation. Keep returned patches in process. */
export async function readPullRequestDiff(
  github: Pick<Octokit, "request">,
  target: PullRequestTarget,
  filePage?: number,
) {
  const params = {
    owner: target.owner,
    repo: target.repo,
    pull_number: target.pullNumber,
    request: { signal: AbortSignal.timeout(PR_READ_TIMEOUT_MS) },
  };

  const before = await readPullRequestMetadata(github, target, params.request.signal);
  if (
    before.head.sha !== target.expectedHeadSha ||
    (target.expectedBaseSha && before.base.sha !== target.expectedBaseSha)
  )
    return { status: "superseded" } as const;
  if (before.state !== "open" || before.draft) return { status: "ineligible" } as const;
  if (before.changed_files > MAX_GITHUB_FILES)
    return { status: "file_limit", pullRequest: before } as const;

  const files: z.output<typeof filePageSchema> = [];
  const lastPage = Math.ceil(before.changed_files / PAGE_SIZE);
  for (let page = filePage ?? 1; page <= (filePage ?? lastPage); page++) {
    const { data } = await github.request("GET /repos/{owner}/{repo}/pulls/{pull_number}/files", {
      ...params,
      page,
      per_page: PAGE_SIZE,
    });
    files.push(...filePageSchema.parse(data));
  }

  // GitHub lists files for the current PR, so check both refs again after pagination.
  const after = await readPullRequestMetadata(github, target, params.request.signal);
  if (after.head.sha !== before.head.sha || after.base.sha !== before.base.sha) {
    return { status: "superseded" } as const;
  }
  if (after.state !== "open" || after.draft) return { status: "ineligible" } as const;
  if (
    files.length !==
      (filePage
        ? Math.min(PAGE_SIZE, Math.max(0, before.changed_files - (filePage - 1) * PAGE_SIZE))
        : before.changed_files) ||
    new Set(files.map((file) => file.filename)).size !== files.length ||
    after.changed_files !== before.changed_files
  ) {
    return { status: "incomplete", pullRequest: before } as const;
  }

  return {
    status: "ready",
    pullRequest: before,
    files: files.map(({ patch, ...file }, index) => ({
      page: filePage ?? Math.floor(index / PAGE_SIZE) + 1,
      ...file,
      diff: parseFilePatch({ patch, additions: file.additions, deletions: file.deletions }),
    })),
  } as const;
}
