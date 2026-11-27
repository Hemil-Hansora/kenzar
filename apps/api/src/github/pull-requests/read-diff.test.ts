import { Octokit } from "@octokit/rest";
import { describe, expect, it, vi } from "vitest";
import { readPullRequestDiff } from "./read-diff";

const headSha = "a".repeat(40);
const baseSha = "b".repeat(40);
const target = {
  owner: "owner",
  repo: "repo",
  githubRepositoryId: 42,
  pullNumber: 10,
  expectedHeadSha: headSha,
};

function fixture(
  options: {
    changes?: number;
    repositoryId?: number;
    updatedBase?: string;
    omitLastFile?: boolean;
  } = {},
) {
  const changes = options.changes ?? 101;
  let metadataReads = 0;
  const fetch = vi.fn(async (url: string) => {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/files")) {
      const start = (Number(parsed.searchParams.get("page")) - 1) * 100;
      const limit = options.omitLastFile ? changes - 1 : changes;
      const files = Array.from(
        { length: Math.max(0, Math.min(100, limit - start)) },
        (_, index) => ({
          filename: `src/file-${start + index}.ts`,
          sha: "c".repeat(40),
          status: "renamed",
          previous_filename: `src/old-${start + index}.ts`,
          additions: 1,
          deletions: 1,
          patch: "@@ -1 +1 @@\n-old\n+new",
        }),
      );
      return Response.json(files);
    }

    return Response.json({
      number: 10,
      node_id: "test-pr",
      title: "Example change",
      user: { login: "owner" },
      html_url: "https://github.com/owner/repo/pull/10",
      state: "open",
      draft: false,
      changed_files: changes,
      base: {
        sha: ++metadataReads > 1 ? (options.updatedBase ?? baseSha) : baseSha,
        ref: "main",
        repo: { id: options.repositoryId ?? 42 },
      },
      head: { sha: headSha, ref: "feature" },
    });
  });
  return { github: new Octokit({ request: { fetch } }), fetch };
}

describe("readPullRequestDiff", () => {
  it("paginates patches, parses changed lines, and retains rename metadata", async () => {
    const { github, fetch } = fixture();
    const result = await readPullRequestDiff(github, target);
    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    expect(result.pullRequest.head.sha).toBe(headSha);
    expect(result.files).toHaveLength(101);
    expect(result.files.at(-1)).toMatchObject({
      filename: "src/file-100.ts",
      previous_filename: "src/old-100.ts",
      status: "renamed",
      diff: { status: "parsed", changedLines: new Set([1]) },
    });
    expect(fetch.mock.calls.map(([url]) => new URL(url).searchParams.get("page"))).toEqual([
      null,
      "1",
      "2",
      null,
    ]);
  });

  it("reloads just the requested file page against the pinned base and head", async () => {
    const { github, fetch } = fixture();
    const result = await readPullRequestDiff(github, { ...target, expectedBaseSha: baseSha }, 2);
    expect(result).toMatchObject({
      status: "ready",
      files: [{ filename: "src/file-100.ts", page: 2 }],
    });
    expect(fetch.mock.calls.map(([url]) => new URL(url).searchParams.get("page"))).toEqual([
      null,
      "2",
      null,
    ]);
    fetch.mockClear();
    await expect(
      readPullRequestDiff(github, { ...target, expectedBaseSha: headSha }, 2),
    ).resolves.toEqual({ status: "superseded" });
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("avoids retrieving files when the webhook head is already stale", async () => {
    const { github, fetch } = fixture();
    await expect(
      readPullRequestDiff(github, { ...target, expectedHeadSha: baseSha }),
    ).resolves.toEqual({ status: "superseded" });
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("rejects stale patches if the base changes during pagination", async () => {
    const { github } = fixture({ updatedBase: "c".repeat(40) });
    await expect(readPullRequestDiff(github, target)).resolves.toEqual({ status: "superseded" });
  });

  it("rejects a pull request from a different repository", async () => {
    const { github, fetch } = fixture({ repositoryId: 43 });
    await expect(readPullRequestDiff(github, target)).rejects.toThrow(
      "outside the requested repository",
    );
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("reports missing pages and GitHub's file limit without returning partial coverage", async () => {
    const incomplete = fixture({ omitLastFile: true });
    await expect(readPullRequestDiff(incomplete.github, target)).resolves.toMatchObject({
      status: "incomplete",
    });
    const tooLarge = fixture({ changes: 3_001 });
    await expect(readPullRequestDiff(tooLarge.github, target)).resolves.toMatchObject({
      status: "file_limit",
    });
    expect(tooLarge.fetch).toHaveBeenCalledOnce();
  });
});
