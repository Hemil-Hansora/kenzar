import type { Octokit } from "@octokit/rest";
import { z } from "zod";
import type { PullRequestTarget } from "./read-diff";

const name = "AI PR Review";
const id = z.number().int().positive();
const remoteCheck = z.object({
  id,
  external_id: z.string().nullable(),
  head_sha: z.string(),
  name: z.string(),
  app: z.object({ id }).nullable(),
});
export type BaselineConclusion = "success" | "neutral" | "cancelled";

export function pullRequestCheck(
  github: Pick<Octokit, "request">,
  target: PullRequestTarget,
  appId: number,
) {
  const params = { owner: target.owner, repo: target.repo };
  const signal = AbortSignal.timeout(35_000);
  const request = { signal };
  return {
    signal,
    async find(externalId: string) {
      for (let page = 1; ; page++) {
        const { data, headers } = await github.request(
          "GET /repos/{owner}/{repo}/commits/{ref}/check-runs",
          {
            ...params,
            request,
            ref: target.expectedHeadSha,
            app_id: appId,
            check_name: name,
            filter: "all",
            per_page: 100,
            page,
          },
        );
        const { check_runs: runs } = z.object({ check_runs: z.array(remoteCheck) }).parse(data);
        const match = runs.find(
          (run) =>
            run.external_id === externalId &&
            run.app?.id === appId &&
            run.name === name &&
            run.head_sha === target.expectedHeadSha,
        );
        if (match) return match.id;
        if (!headers.link?.includes('rel="next"')) return;
      }
    },
    async start(externalId: string, startedAt: Date) {
      const { data } = await github.request("POST /repos/{owner}/{repo}/check-runs", {
        ...params,
        request,
        name,
        head_sha: target.expectedHeadSha,
        external_id: externalId,
        status: "in_progress",
        started_at: startedAt.toISOString(),
        output: {
          title: "Review in progress",
          summary: `Reviewing commit ${target.expectedHeadSha}.`,
        },
      });
      return remoteCheck.pick({ id: true }).parse(data).id;
    },
    async complete(
      checkRunId: number,
      conclusion: BaselineConclusion,
      completedAt: Date,
      summary: string,
    ) {
      await github.request("PATCH /repos/{owner}/{repo}/check-runs/{check_run_id}", {
        ...params,
        request,
        check_run_id: checkRunId,
        status: "completed",
        conclusion,
        completed_at: completedAt.toISOString(),
        output: { title: name, summary },
      });
    },
  };
}
