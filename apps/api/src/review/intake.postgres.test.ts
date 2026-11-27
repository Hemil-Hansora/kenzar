import { randomInt, randomUUID } from "node:crypto";
import { Octokit } from "@octokit/rest";
import {
  aiRuns,
  createDb,
  eq,
  githubInstallations,
  inArray,
  pullRequests,
  repositories,
  repositorySettings,
  reviewFileTasks,
  reviews,
  user,
} from "@repo/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { analyzeFile, finalizeAnalysis, listAnalysisTasks } from "./analyze";
import { validateFindings } from "./baseline";
import { publishBaselineReview } from "./publish";
import { syncReviewCheck } from "./check-run";
import { prepareReview } from "./intake";

const databaseUrl = process.env.KENZAR_TEST_DATABASE_URL;
const baseSha = "b".repeat(40);
const headSha = "a".repeat(40);
const nextHeadSha = "c".repeat(40);
const blobSha = "d".repeat(40);
const ownerId = randomUUID();
const githubRepoId = randomInt(1, 2 ** 40);
const githubInstallationId = randomInt(1, 2 ** 40);

function fixture(currentHead = headSha, changedFiles = 5, prNumber = 12) {
  const file = {
    status: "modified",
    sha: blobSha,
    additions: 1,
    deletions: 1,
    patch: "@@ -1 +1 @@\n-secret-old\n+secret-new",
  };
  const fetch = vi.fn(async (url: string) =>
    Response.json(
      new URL(url).pathname.endsWith("/files")
        ? [
            { ...file, filename: "src/code.ts" },
            { ...file, filename: "docs/README.md" },
            { ...file, filename: "ignore/asset.ts" },
            { ...file, filename: "src/missing.jsx", patch: undefined },
            { ...file, filename: "dist/generated.js" },
          ]
        : {
            number: prNumber,
            node_id: "pr-node-id",
            title: "Test PR",
            draft: false,
            state: "open",
            user: { login: "author" },
            html_url: `https://github.com/owner/${ownerId}/pull/${prNumber}`,
            changed_files: changedFiles,
            head: { sha: currentHead, ref: "feature" },
            base: { sha: baseSha, ref: "main", repo: { id: githubRepoId } },
          },
    ),
  );
  const github = { forRepository: vi.fn(async () => new Octokit({ request: { fetch } })) };
  return { github, fetch };
}

describe.skipIf(!databaseUrl)("P2 review intake with isolated PostgreSQL", () => {
  let db: ReturnType<typeof createDb>["db"];
  let close: ReturnType<typeof createDb>["close"];
  let repositoryId: string;

  beforeAll(async () => {
    ({ db, close } = createDb(databaseUrl!));
    await db.insert(user).values({ id: ownerId, name: ownerId, email: `${ownerId}@example.com` });
    const [installation] = await db
      .insert(githubInstallations)
      .values({
        ownerUserId: ownerId,
        githubInstallationId,
        accountLogin: "owner",
        accountType: "User",
      })
      .returning();
    const [repository] = await db
      .insert(repositories)
      .values({
        githubRepoId,
        installationId: installation!.id,
        fullName: `owner/${ownerId}`,
        owner: "owner",
        name: ownerId,
        isEnabled: true,
      })
      .returning();
    repositoryId = repository!.id;
    await db.insert(repositorySettings).values({ repositoryId, ignoredPaths: ["ignore/**"] });
  });

  afterAll(async () => {
    if (!close) return;
    try {
      const ids = db
        .select({ id: pullRequests.id })
        .from(pullRequests)
        .where(eq(pullRequests.repositoryId, repositoryId));
      const reviewIds = db
        .select({ id: reviews.id })
        .from(reviews)
        .where(inArray(reviews.pullRequestId, ids));
      await db.delete(aiRuns).where(inArray(aiRuns.reviewId, reviewIds));
      await db.delete(reviewFileTasks).where(inArray(reviewFileTasks.reviewId, reviewIds));
      await db.delete(reviews).where(inArray(reviews.pullRequestId, ids));
      await db.delete(pullRequests).where(eq(pullRequests.repositoryId, repositoryId));
      await db.delete(repositorySettings).where(eq(repositorySettings.repositoryId, repositoryId));
      await db.delete(repositories).where(eq(repositories.id, repositoryId));
      await db.delete(githubInstallations).where(eq(githubInstallations.ownerUserId, ownerId));
      await db.delete(user).where(eq(user.id, ownerId));
    } finally {
      await close();
    }
  });

  it("writes one immutable review and one task per file when a request is retried concurrently", async () => {
    await db
      .update(repositorySettings)
      .set({ version: 1 })
      .where(eq(repositorySettings.repositoryId, repositoryId));
    const { github, fetch } = fixture();
    const request = { repositoryId, prNumber: 12, headSha, action: "opened" } as const;
    const [first, duplicate] = await Promise.all([
      prepareReview(db, github, request, "p2-intake"),
      prepareReview(db, github, request, "p2-intake"),
    ]);
    expect(first).toEqual(duplicate);
    expect(first).toMatchObject({ status: "queued", reviewId: expect.any(String) });
    expect(github.forRepository).toHaveBeenCalledWith(githubInstallationId, githubRepoId);
    const [review] = await db.select().from(reviews).where(eq(reviews.requestKey, "p2-intake"));
    expect(review).toMatchObject({
      baseSha,
      headSha,
      policyVersion: "baseline-v2",
      settingsSnapshot: { confidenceMedium: 0.7, ignoredPaths: ["ignore/**"], version: 1 },
      coverage: { total: 5, queued: 1, skipped: 4, complete: false },
    });
    const tasks = await db
      .select()
      .from(reviewFileTasks)
      .where(eq(reviewFileTasks.reviewId, review!.id));
    expect(tasks).toHaveLength(5);
    expect(tasks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          filePath: "src/code.ts",
          status: "queued",
          headBlobSha: blobSha,
        }),
        expect.objectContaining({ filePath: "docs/README.md", skipReason: "unsupported_file" }),
        expect.objectContaining({ filePath: "ignore/asset.ts", skipReason: "ignored_path" }),
        expect.objectContaining({
          filePath: "dist/generated.js",
          skipReason: "generated_or_vendored",
        }),
        expect.objectContaining({
          filePath: "src/missing.jsx",
          skipReason: "no_patch",
          contextManifest: expect.objectContaining({ coverageIncomplete: true }),
        }),
      ]),
    );
    expect(JSON.stringify(tasks)).not.toContain("secret-new");
    await db
      .update(repositorySettings)
      .set({ version: 2 })
      .where(eq(repositorySettings.repositoryId, repositoryId));
    const calls = fetch.mock.calls.length;
    await expect(prepareReview(db, github, request, "p2-intake")).resolves.toEqual(first);
    expect(fetch).toHaveBeenCalledTimes(calls);
  });

  it("rejects a stale webhook and supersedes the previous queued review when a new head is accepted", async () => {
    const request = { repositoryId, prNumber: 13, headSha, action: "synchronize" } as const;
    const initial = fixture(headSha, 5, request.prNumber);
    await db
      .update(repositorySettings)
      .set({ version: 1 })
      .where(eq(repositorySettings.repositoryId, repositoryId));
    await prepareReview(db, initial.github, request, "p2-previous");
    await db
      .update(repositorySettings)
      .set({ version: 2 })
      .where(eq(repositorySettings.repositoryId, repositoryId));
    const { github, fetch } = fixture(nextHeadSha, 5, request.prNumber);
    await expect(prepareReview(db, github, request, "p2-stale")).resolves.toEqual({
      status: "superseded",
    });
    expect(fetch).toHaveBeenCalledOnce();
    await expect(
      prepareReview(db, github, { ...request, headSha: nextHeadSha }, "p2-current"),
    ).resolves.toMatchObject({ status: "queued" });
    const rows = await db.select().from(reviews);
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          requestKey: "p2-previous",
          status: "superseded",
          settingsSnapshot: expect.objectContaining({ version: 1 }),
        }),
        expect.objectContaining({
          requestKey: "p2-current",
          status: "queued",
          settingsSnapshot: expect.objectContaining({ version: 2 }),
        }),
      ]),
    );
    expect(rows.some((row) => row.requestKey === "p2-stale")).toBe(false);
  });

  it("persists one model invocation and records analysis coverage across retries", async () => {
    const { github } = fixture(headSha, 5, 14);
    const request = { repositoryId, prNumber: 14, headSha, action: "opened" } as const;
    const prepared = await prepareReview(db, github, request, "p2-analysis");
    if (!("reviewId" in prepared) || !prepared.reviewId) throw new Error("Missing review");
    const { reviewId } = prepared;
    const [taskId] = await listAnalysisTasks(db, reviewId);
    if (!taskId) throw new Error("Missing task");
    const candidates = [
      {
        path: "src/code.ts",
        line: 1,
        endLine: null,
        category: "bug" as const,
        severity: "medium" as const,
        title: "Example regression",
        confidence: 0.9,
        explanation: "The changed return value affects callers.",
        evidence: "secret-new",
      },
    ];
    const model = {
      model: "model-fixture",
      review: vi.fn(async () => ({ candidates, inputTokens: 90, outputTokens: 20 })),
    };
    await analyzeFile(db, github, model, 400_000, request, reviewId, taskId);
    await analyzeFile(db, github, model, 400_000, request, reviewId, taskId);
    await finalizeAnalysis(db, reviewId);

    expect(model.review).toHaveBeenCalledOnce();
    const [task] = await db.select().from(reviewFileTasks).where(eq(reviewFileTasks.id, taskId));
    expect(task).toMatchObject({ status: "succeeded", candidates, attemptCount: 1 });
    const runs = await db.select().from(aiRuns).where(eq(aiRuns.reviewId, reviewId));
    expect(runs).toMatchObject([
      { model: "model-fixture", status: "succeeded", inputTokens: 90, outputTokens: 20 },
    ]);
    const [review] = await db.select().from(reviews).where(eq(reviews.id, reviewId));
    expect(review).toMatchObject({
      analysisCompletedAt: expect.any(Date),
      coverage: { reviewed: 1, skipped: 4, failed: 0, complete: false },
      stats: { invocations: 1, inputTokens: 90, outputTokens: 20 },
    });
  });

  it("supersedes analysis when the pinned head changes before a model call", async () => {
    const { github } = fixture(headSha, 5, 15);
    const request = { repositoryId, prNumber: 15, headSha, action: "opened" } as const;
    const prepared = await prepareReview(db, github, request, "p2-analysis-stale");
    if (!("reviewId" in prepared) || !prepared.reviewId) throw new Error("Missing review");
    const { reviewId } = prepared;
    const [taskId] = await listAnalysisTasks(db, reviewId);
    if (!taskId) throw new Error("Missing task");
    const model = { model: "unused", review: vi.fn() };
    await analyzeFile(
      db,
      fixture(nextHeadSha, 5, 15).github,
      model,
      400_000,
      request,
      reviewId,
      taskId,
    );
    const [review] = await db.select().from(reviews).where(eq(reviews.id, reviewId));
    expect(review?.status).toBe("superseded");
    expect(model.review).not.toHaveBeenCalled();
  });

  async function preparePublication(prNumber: number, key = `publication-${prNumber}`) {
    const request = { repositoryId, prNumber, headSha, action: "opened" } as const;
    const { github } = fixture(headSha, 5, prNumber);
    const prepared = await prepareReview(db, github, request, key);
    if (!("reviewId" in prepared) || !prepared.reviewId) throw new Error("Missing review");
    const { reviewId } = prepared;
    const good = {
      path: "src/code.ts",
      line: 1,
      endLine: null,
      category: "bug",
      severity: "medium",
      title: "Changed fallback",
      explanation: "The fallback changes for callers.",
      evidence: "secret-new",
      confidence: 0.95,
    };
    await db
      .update(reviewFileTasks)
      .set({
        status: "succeeded",
        candidates: [good, { ...good, severity: "high", title: "Await verification" }],
      })
      .where(eq(reviewFileTasks.id, (await listAnalysisTasks(db, reviewId))[0]!));
    await finalizeAnalysis(db, reviewId);
    return { request, reviewId };
  }

  it("publishes one COMMENT and reconciles it after GitHub accepts the POST but the response is lost", async () => {
    const { request, reviewId } = await preparePublication(16);
    const metadata = fixture(headSha, 5, request.prNumber);
    const post = vi.fn();
    const posted: unknown[] = [];
    let visible = false;
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      const path = new URL(url).pathname;
      if (path.endsWith("/comments")) return Response.json([]);
      if (path.endsWith("/reviews") && init?.method === "POST") {
        const body = JSON.parse(String(init.body));
        post(body);
        posted.push({ id: 701, state: "COMMENTED", body: body.body, commit_id: body.commit_id });
        throw new Error("Lost response");
      }
      if (path.endsWith("/reviews")) return Response.json(visible ? posted : []);
      return metadata.fetch(url);
    });
    const github = { forRepository: async () => new Octokit({ request: { fetch } }) };
    await expect(publishBaselineReview(db, github, request, reviewId, "fixture")).rejects.toThrow();
    await expect(publishBaselineReview(db, github, request, reviewId, "fixture")).rejects.toThrow(
      "GITHUB_PUBLICATION_UNCONFIRMED",
    );
    expect(post).toHaveBeenCalledTimes(1);
    visible = true;
    await publishBaselineReview(db, github, request, reviewId, "fixture");
    await publishBaselineReview(db, github, request, reviewId, "fixture");
    expect(post).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        event: "COMMENT",
        commit_id: headSha,
        body: expect.stringContaining("Coverage: incomplete"),
        comments: [
          expect.objectContaining({
            path: "src/code.ts",
            line: 1,
            side: "RIGHT",
            body: expect.stringContaining("fingerprint="),
          }),
        ],
      }),
    );
    const [review] = await db.select().from(reviews).where(eq(reviews.id, reviewId));
    expect(review).toMatchObject({
      githubReviewId: 701,
      status: "partial",
      assessment: "inconclusive",
    });
  });

  it("suppresses an existing inline fingerprint on a separate review of the same head", async () => {
    const first = await preparePublication(19);
    const metadata = fixture(headSha, 5, first.request.prNumber);
    const post = vi.fn();
    let previousComments: unknown[] = [];
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      const path = new URL(url).pathname;
      if (path.endsWith("/comments")) return Response.json(previousComments);
      if (path.endsWith("/reviews") && init?.method === "POST") {
        const payload = JSON.parse(String(init.body));
        post(payload);
        previousComments = payload.comments;
        return Response.json({ id: 710 + post.mock.calls.length });
      }
      return metadata.fetch(url);
    });
    const github = { forRepository: async () => new Octokit({ request: { fetch } }) };
    await publishBaselineReview(db, github, first.request, first.reviewId, "fixture");
    const next = await preparePublication(19, "publication-19-repeat");
    await publishBaselineReview(db, github, next.request, next.reviewId, "fixture");
    expect(post).toHaveBeenCalledTimes(2);
    expect(post).toHaveBeenLastCalledWith(
      expect.objectContaining({
        comments: [],
        body: expect.stringContaining("duplicate or over-limit: 1"),
      }),
    );
  });

  it("supersedes a review without posting when the head changed after analysis", async () => {
    const { request, reviewId } = await preparePublication(17);
    const metadata = fixture(nextHeadSha, 5, request.prNumber);
    const fetch = vi.fn(async (url: string) =>
      new URL(url).pathname.endsWith("/comments") ? Response.json([]) : metadata.fetch(url),
    );
    const github = { forRepository: async () => new Octokit({ request: { fetch } }) };
    await publishBaselineReview(db, github, request, reviewId, "fixture");
    const [review] = await db.select().from(reviews).where(eq(reviews.id, reviewId));
    expect(review).toMatchObject({ status: "superseded", githubReviewId: null });
    expect(fetch.mock.calls.some(([url]) => new URL(url).pathname.endsWith("/reviews"))).toBe(
      false,
    );
  });

  it("drops an indexed invalid comment once and rechecks the PR before re-submitting", async () => {
    const { request, reviewId } = await preparePublication(18);
    const metadata = fixture(headSha, 5, request.prNumber);
    const post = vi.fn();
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      const path = new URL(url).pathname;
      if (path.endsWith("/comments")) return Response.json([]);
      if (path.endsWith("/reviews") && init?.method === "POST") {
        post(JSON.parse(String(init.body)));
        return post.mock.calls.length === 1
          ? Response.json(
              { message: "Validation failed", errors: [{ field: "comments[0].line" }] },
              { status: 422 },
            )
          : Response.json({ id: 702 });
      }
      return metadata.fetch(url);
    });
    const github = { forRepository: async () => new Octokit({ request: { fetch } }) };
    await publishBaselineReview(db, github, request, reviewId, "fixture");
    expect(post).toHaveBeenCalledTimes(2);
    expect(post).toHaveBeenLastCalledWith(
      expect.objectContaining({
        comments: [],
        body: expect.stringContaining("GitHub rejected 1 inline comment"),
      }),
    );
    expect(metadata.fetch).toHaveBeenCalledTimes(2);
  });

  it.each([
    {
      prNumber: 20,
      status: "succeeded",
      assessment: "approved",
      current: headSha,
      conclusion: "success",
    },
    {
      prNumber: 21,
      status: "partial",
      assessment: "inconclusive",
      current: headSha,
      conclusion: "neutral",
    },
    {
      prNumber: 22,
      status: "superseded",
      assessment: null,
      current: nextHeadSha,
      conclusion: "cancelled",
    },
    {
      prNumber: 23,
      status: "succeeded",
      assessment: "approved",
      current: nextHeadSha,
      conclusion: "cancelled",
    },
  ])(
    "reconciles a lost check creation and completes it as $conclusion for PR $prNumber",
    async ({ prNumber, status, assessment, current, conclusion }) => {
      const request = { repositoryId, prNumber, headSha, action: "opened" } as const;
      const prepared = await prepareReview(
        db,
        fixture(headSha, 5, prNumber).github,
        request,
        `check-${prNumber}`,
      );
      if (!("reviewId" in prepared) || !prepared.reviewId) throw new Error("Missing review");
      const { reviewId } = prepared;
      const appId = 119;
      const checkId = 831;
      const starts = vi.fn();
      const updates = vi.fn();
      let externalId = "";
      let metadata = fixture(headSha, 5, prNumber);
      const fetch = vi.fn(async (url: string, init?: RequestInit) => {
        const endpoint = new URL(url);
        const path = endpoint.pathname;
        if (path.endsWith("/check-runs") && init?.method === "POST") {
          const payload = JSON.parse(String(init.body));
          starts(payload);
          externalId = payload.external_id;
          throw new Error("Lost response");
        }
        if (path.endsWith("/check-runs")) {
          expect(endpoint.searchParams.get("app_id")).toBe(String(appId));
          const item = {
            id: checkId,
            external_id: externalId,
            name: "AI PR Review",
            head_sha: headSha,
          };
          return Response.json({
            check_runs: [
              { ...item, id: 777, app: { id: appId + 1 } },
              { ...item, app: { id: appId } },
            ],
          });
        }
        if (path.endsWith(`/check-runs/${checkId}`)) {
          expect(init?.method).toBe("PATCH");
          updates(JSON.parse(String(init?.body)));
          return Response.json({ id: checkId });
        }
        return metadata.fetch(url);
      });
      const github = { forRepository: async () => new Octokit({ request: { fetch } }) };
      await expect(
        syncReviewCheck(db, github, request, reviewId, appId, "start"),
      ).rejects.toThrow();
      await syncReviewCheck(db, github, request, reviewId, appId, "start");
      expect(starts).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          name: "AI PR Review",
          head_sha: headSha,
          status: "in_progress",
          external_id: `kenzar-review:${reviewId}`,
        }),
      );
      await db
        .update(reviews)
        .set({
          status,
          assessment,
          completedAt: new Date(),
          summary: "Reviewed one file.",
        })
        .where(eq(reviews.id, reviewId));
      metadata = fixture(current, 5, prNumber);
      await syncReviewCheck(db, github, request, reviewId, appId, "complete");
      expect(updates).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          status: "completed",
          conclusion,
          output: expect.objectContaining({ summary: expect.stringContaining(headSha) }),
        }),
      );
      const [review] = await db.select().from(reviews).where(eq(reviews.id, reviewId));
      expect(review?.githubCheckRunId).toBe(checkId);
    },
  );

  it.each([
    { prNumber: 24, hasFinding: true, assessment: "changes_recommended", commentCount: 1 },
    { prNumber: 25, hasFinding: false, assessment: "inconclusive", commentCount: 0 },
  ])(
    "reviews the current head and publishes $assessment with a neutral check",
    async ({ prNumber, hasFinding, assessment, commentCount }) => {
      const request = {
        repositoryId,
        prNumber,
        headSha: nextHeadSha,
        action: "synchronize",
      } as const;
      const latest = fixture(nextHeadSha, 1, prNumber);
      const output = vi.fn();
      const checkUpdate = vi.fn();
      const fetch = vi.fn(async (url: string, init?: RequestInit) => {
        const path = new URL(url).pathname;
        if (path.endsWith("/files"))
          return Response.json([
            {
              filename: "src/code.ts",
              sha: blobSha,
              status: "modified",
              additions: 1,
              deletions: 0,
              patch: "@@ -1 +1,2 @@\n const fee = 10;\n+fee = 0;",
            },
          ]);
        if (path.endsWith("/comments")) return Response.json([]);
        if (path.endsWith("/reviews") && init?.method === "POST") {
          output(JSON.parse(String(init.body)));
          return Response.json({ id: 910 });
        }
        if (path.endsWith("/check-runs") && init?.method === "POST")
          return Response.json({ id: 911 });
        if (path.endsWith("/check-runs/911") && init?.method === "PATCH") {
          checkUpdate(JSON.parse(String(init.body)));
          return Response.json({ id: 911 });
        }
        return latest.fetch(url);
      });
      const github = { forRepository: async () => new Octokit({ request: { fetch } }) };
      await expect(
        prepareReview(db, github, { ...request, headSha }, `settled-old-${prNumber}`),
      ).resolves.toEqual({ status: "superseded" });
      expect(fetch).toHaveBeenCalledOnce();

      const prepared = await prepareReview(db, github, request, `settled-current-${prNumber}`);
      if (!("reviewId" in prepared) || !prepared.reviewId) throw new Error("Missing review");
      const { reviewId } = prepared;
      const [taskId] = await listAnalysisTasks(db, reviewId);
      if (!taskId) throw new Error("Missing task");
      const model = {
        model: "fixture-model",
        async review(input: Parameters<typeof validateFindings>[0]) {
          const findings = hasFinding
            ? [
                {
                  path: input.path,
                  line: 2,
                  endLine: null,
                  severity: "medium",
                  category: "bug",
                  confidence: 0.95,
                  title: "Assignment to a constant",
                  explanation:
                    "This throws when the module runs. Remove the reassignment or use let if the value must change.",
                  evidence: "fee = 0;",
                },
              ]
            : [];
          return {
            candidates: validateFindings(input, { findings }),
            inputTokens: 20,
            outputTokens: 15,
          };
        },
      };
      await syncReviewCheck(db, github, request, reviewId, 117, "start");
      await analyzeFile(db, github, model, 400_000, request, reviewId, taskId);
      await finalizeAnalysis(db, reviewId);
      await publishBaselineReview(db, github, request, reviewId, "fixture");
      await syncReviewCheck(db, github, request, reviewId, 117, "complete");

      expect(output).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          event: "COMMENT",
          commit_id: nextHeadSha,
          body: expect.stringContaining(
            hasFinding ? "found changes worth checking" : "found nothing it could report",
          ),
        }),
      );
      expect(output.mock.calls[0]?.[0].comments).toHaveLength(commentCount);
      if (hasFinding)
        expect(output.mock.calls[0]?.[0].comments[0]).toMatchObject({
          path: "src/code.ts",
          line: 2,
          side: "RIGHT",
        });
      expect(checkUpdate).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ conclusion: "neutral" }),
      );
      const [review] = await db.select().from(reviews).where(eq(reviews.id, reviewId));
      expect(review).toMatchObject({
        status: "succeeded",
        assessment,
        policyVersion: "baseline-v2",
        coverage: { reviewed: 1, complete: true },
      });
    },
  );

  it("records incomplete GitHub coverage and refuses to fetch disabled repositories", async () => {
    const { github } = fixture(nextHeadSha, 6);
    const request = {
      repositoryId,
      prNumber: 12,
      headSha: nextHeadSha,
      action: "synchronize",
    } as const;
    await expect(prepareReview(db, github, request, "p2-incomplete")).resolves.toMatchObject({
      status: "failed",
    });
    const [review] = await db.select().from(reviews).where(eq(reviews.requestKey, "p2-incomplete"));
    expect(review).toMatchObject({
      errorCode: "INCOMPLETE_FILE_LIST",
      assessment: "inconclusive",
      coverage: { total: 6, complete: false },
    });
    await db
      .update(repositories)
      .set({ isEnabled: false })
      .where(eq(repositories.id, repositoryId));
    github.forRepository.mockClear();
    await expect(prepareReview(db, github, request, "p2-disabled")).resolves.toEqual({
      status: "repository_unavailable",
    });
    expect(github.forRepository).not.toHaveBeenCalled();
    await db.update(repositories).set({ isEnabled: true }).where(eq(repositories.id, repositoryId));
  });
});
