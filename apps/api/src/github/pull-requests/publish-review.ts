import type { Octokit } from "@octokit/rest";
import { z } from "zod";
import { readPullRequestMetadata, type PullRequestTarget } from "./read-diff";

const remoteReview = z.object({
  id: z.number().int().positive(),
  body: z.string().nullable(),
  commit_id: z.string().nullable(),
  state: z.string(),
});
const remoteComment = z.object({ body: z.string() });
const errors = z.object({
  errors: z
    .array(
      z.object({
        field: z.string(),
      }),
    )
    .min(1),
});
export type InlineComment = {
  path: string;
  line: number;
  side: "RIGHT";
  start_line?: number;
  start_side?: "RIGHT";
  body: string;
};

export function reviewPublication(
  github: Pick<Octokit, "request" | "paginate">,
  target: PullRequestTarget,
) {
  const params = { owner: target.owner, repo: target.repo, pull_number: target.pullNumber };
  const signal = AbortSignal.timeout(35_000);
  const request = { signal };
  const pageParams = { ...params, request, per_page: 100 };

  return {
    async findReview(marker: string) {
      for await (const page of github.paginate.iterator(
        "GET /repos/{owner}/{repo}/pulls/{pull_number}/reviews",
        pageParams,
      )) {
        const found = z
          .array(remoteReview)
          .parse(page.data)
          .find(
            (review) =>
              review.state === "COMMENTED" &&
              review.commit_id === target.expectedHeadSha &&
              review.body?.endsWith("\n" + marker),
          );
        if (found) return found;
      }
    },
    async fingerprints() {
      const markers = new Set<string>();
      for await (const page of github.paginate.iterator(
        "GET /repos/{owner}/{repo}/pulls/{pull_number}/comments",
        pageParams,
      )) {
        for (const comment of z.array(remoteComment).parse(page.data)) {
          const marker = comment.body.split("\n").at(-1);
          if (marker && /^<!-- ai-pr-reviewer:fingerprint=[a-f0-9]{64} -->$/.test(marker))
            markers.add(marker);
        }
      }
      return markers;
    },
    async isCurrent() {
      const pr = await readPullRequestMetadata(github, target, signal);
      return (
        pr.head.sha === target.expectedHeadSha &&
        pr.base.sha === target.expectedBaseSha &&
        pr.state === "open" &&
        !pr.draft
      );
    },
    async submit(body: string, comments: InlineComment[]) {
      try {
        const { data } = await github.request(
          "POST /repos/{owner}/{repo}/pulls/{pull_number}/reviews",
          {
            ...params,
            request,
            body,
            comments,
            event: "COMMENT",
            commit_id: target.expectedHeadSha,
          },
        );
        return { status: "posted", id: remoteReview.pick({ id: true }).parse(data).id } as const;
      } catch (error) {
        const rejected = z
          .object({ status: z.literal(422), response: z.object({ data: z.unknown() }).optional() })
          .safeParse(error);
        if (!rejected.success) throw error;
        const parsed = errors.safeParse(rejected.data.response?.data);
        const indices = parsed.success
          ? parsed.data.errors.map(({ field }) => {
              const match =
                /^comments\[(\d+)\](?:\.(?:line|start_line|path|side|start_side|position))?$/.exec(
                  field,
                );
              return match ? Number(match[1]) : -1;
            })
          : [];
        if (!indices.length || indices.some((index) => index < 0 || index >= comments.length)) {
          return { status: "rejected" } as const;
        }
        return { status: "invalid_comments", indices: new Set(indices) } as const;
      }
    },
  };
}
