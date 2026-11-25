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

type PullRequestTarget = {
  owner: string;
  repo: string;
  githubRepositoryId: number;
  pullNumber: number;
  expectedHeadSha: string;
};

/** Pass an Octokit authenticated for the owning App installation. Keep returned patches in process. */
export async function readPullRequestDiff(
  github: Pick<Octokit, "request">,
  target: PullRequestTarget,
) {
  const params = {
    owner: target.owner,
    repo: target.repo,
    pull_number: target.pullNumber,
    request: { signal: AbortSignal.timeout(PR_READ_TIMEOUT_MS) },
  };

  async function readMetadata() {
    const { data } = await github.request("GET /repos/{owner}/{repo}/pulls/{pull_number}", params);
    const pr = pullRequestSchema.parse(data);
    if (pr.base.repo.id !== target.githubRepositoryId || pr.number !== target.pullNumber) {
      throw new Error("GitHub returned a pull request outside the requested repository.");
    }
    return pr;
  }

  const before = await readMetadata();
  if (before.head.sha !== target.expectedHeadSha) return { status: "superseded" } as const;
  if (before.state !== "open" || before.draft) return { status: "ineligible" } as const;
  if (before.changed_files > MAX_GITHUB_FILES) return { status: "file_limit" } as const;

  const files: z.output<typeof filePageSchema> = [];
  for (let page = 1; page <= Math.ceil(before.changed_files / PAGE_SIZE); page++) {
    const { data } = await github.request("GET /repos/{owner}/{repo}/pulls/{pull_number}/files", {
      ...params,
      page,
      per_page: PAGE_SIZE,
    });
    files.push(...filePageSchema.parse(data));
  }

  // GitHub lists files for the current PR, so check both refs again after pagination.
  const after = await readMetadata();
  if (after.head.sha !== before.head.sha || after.base.sha !== before.base.sha) {
    return { status: "superseded" } as const;
  }
  if (after.state !== "open" || after.draft) return { status: "ineligible" } as const;
  if (
    files.length !== before.changed_files ||
    new Set(files.map((file) => file.filename)).size !== files.length ||
    after.changed_files !== before.changed_files
  ) {
    return { status: "incomplete" } as const;
  }

  return {
    status: "ready",
    pullRequest: before,
    files: files.map(({ patch, ...file }) => ({
      ...file,
      diff: parseFilePatch({ patch, additions: file.additions, deletions: file.deletions }),
    })),
  } as const;
}
