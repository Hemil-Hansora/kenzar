import { createHmac, randomInt, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import { installUrlSchema } from "@repo/shared";
import { z } from "zod";
import {
  account,
  and,
  createDb,
  eq,
  githubInstallations,
  outboxEvents,
  repositories,
  repositorySettings,
  sql,
  user,
  webhookDeliveries,
} from "@repo/db";
import { OutboxDispatcher } from "../outbox/dispatcher";
import type { AuthorizedInstallation } from "./installation/client";
import { InstallationRepository } from "./installation/repository";
import { createInstallationRoutes } from "./installation/routes";
import {
  DrizzleWebhookRepository,
  type WebhookRepository,
  type WebhookTransaction,
} from "./webhooks/repository";
import { WebhookService } from "./webhooks/processor";

const databaseUrl = process.env.KENZAR_TEST_DATABASE_URL;
const secret = "webhook-integration-secret";

describe.skipIf(!databaseUrl)("P1 with isolated PostgreSQL", () => {
  let db: ReturnType<typeof createDb>["db"];
  let close: ReturnType<typeof createDb>["close"];
  let store: InstallationRepository;
  const ownerId = randomUUID();
  const otherOwnerId = randomUUID();
  const githubInstallationId = randomInt(1, 2 ** 40);
  const githubRepositoryId = randomInt(1, 2 ** 40);
  const installation: AuthorizedInstallation = {
    githubInstallationId,
    accountLogin: "kenzar-fixture",
    accountType: "User",
    repositories: [
      {
        githubRepoId: githubRepositoryId,
        owner: "kenzar-fixture",
        name: ownerId,
        fullName: `kenzar-fixture/${ownerId}`,
        defaultBranch: "trunk",
        isPrivate: true,
      },
    ],
  };

  beforeAll(async () => {
    ({ db, close } = createDb(databaseUrl!));
    store = new InstallationRepository(db);
    await db.insert(user).values(
      [ownerId, otherOwnerId].map((id) => ({
        id,
        name: id,
        email: `${id}@example.com`,
      })),
    );
    await db.insert(account).values({
      id: randomUUID(),
      userId: ownerId,
      providerId: "github",
      accountId: "42",
      updatedAt: new Date(),
    });
    const webOrigin = "http://localhost:3001";
    const app = new Hono().route(
      "/api/v1",
      createInstallationRoutes({
        getSession: async () => ({ user: { id: ownerId }, session: { id: "test-session" } }),
        repository: store,
        github: {
          installUrl: async () => "https://github.com/apps/test/installations/new",
          authorizationUrl: (state) => `https://github.com/login/oauth/authorize?state=${state}`,
          verify: async (input) => {
            expect(input).toMatchObject({ githubUserId: "42", installationId: undefined });
            return installation;
          },
        },
        secret,
        apiUrl: "http://localhost:3000",
        webOrigin,
        afterConnect: () => {},
      }),
    );
    const start = await app.request("/api/v1/github/install-url?mode=existing");
    const { data } = z.object({ data: installUrlSchema }).parse(await start.json());
    const state = new URL(data.url).searchParams.get("state");
    const callback = await app.request(`/api/v1/github/callback?state=${state}&code=test`, {
      headers: { cookie: start.headers.get("set-cookie")?.split(";")[0] ?? "" },
    });
    expect(callback.status).toBe(302);
    expect(callback.headers.get("location")).toBe(webOrigin);
  });
  afterAll(async () => {
    if (!close) return;
    try {
      const linked = db
        .select({ id: githubInstallations.id })
        .from(githubInstallations)
        .where(eq(githubInstallations.ownerUserId, ownerId));
      const linkedRepos = db
        .select({ id: repositories.id })
        .from(repositories)
        .where(sql`${repositories.installationId} in (${linked})`);
      await db
        .delete(outboxEvents)
        .where(
          sql`${outboxEvents.payload}->>'repositoryId' in (select id::text from (${linkedRepos}) as linked_repos)`,
        );
      await db
        .delete(repositorySettings)
        .where(sql`${repositorySettings.repositoryId} in (${linkedRepos})`);
      await db.delete(repositories).where(sql`${repositories.installationId} in (${linked})`);
      await db.delete(githubInstallations).where(eq(githubInstallations.ownerUserId, ownerId));
      await db.delete(user).where(sql`${user.id} in (${ownerId}, ${otherOwnerId})`);
    } finally {
      await close();
    }
  });

  it("syncs settings and enforces ownership on installation links, listing and toggles", async () => {
    await expect(store.requireGitHubAccount(ownerId)).resolves.toBe("42");
    const {
      items: [repo],
    } = await store.list(ownerId);
    expect(repo).toMatchObject({
      fullName: installation.repositories[0]?.fullName,
      defaultBranch: "trunk",
      isEnabled: false,
    });
    const [settings] = await db
      .select()
      .from(repositorySettings)
      .where(eq(repositorySettings.repositoryId, repo!.id));
    expect(settings).toMatchObject({ autoReview: true, version: 1 });
    const queued = await db
      .select()
      .from(outboxEvents)
      .where(sql`${outboxEvents.payload}->>'repositoryId' = ${repo!.id}`);
    expect(queued).toMatchObject([{ eventName: "repository.index.requested", status: "pending" }]);
    await expect(store.connect(otherOwnerId, installation)).rejects.toMatchObject({ status: 409 });
    await expect(store.list(otherOwnerId)).resolves.toMatchObject({ items: [] });
    await expect(store.setEnabled(otherOwnerId, repo!.id, true)).rejects.toMatchObject({
      status: 404,
    });
    await expect(store.setEnabled(ownerId, repo!.id, true)).resolves.toMatchObject({
      isEnabled: true,
    });
    await store.connect(ownerId, installation);
    await expect(store.list(ownerId)).resolves.toMatchObject({ items: [{ isEnabled: true }] });
  });

  it("commits webhook dedupe with the outbox and recovers a send with an uncertain result", async () => {
    const {
      items: [repo],
    } = await store.list(ownerId);
    await store.setEnabled(ownerId, repo!.id, true);
    const deliveryId = randomUUID();
    const headSha = "a".repeat(40);
    const body = JSON.stringify({
      action: "synchronize",
      number: 12,
      installation: { id: githubInstallationId },
      repository: {
        id: githubRepositoryId,
        name: ownerId,
        full_name: installation.repositories[0]?.fullName,
        private: true,
        default_branch: "trunk",
      },
      pull_request: { draft: false, head: { sha: headSha } },
    });
    const repository = new DrizzleWebhookRepository(db);
    const redeliver = (webhookStore: WebhookRepository = repository) =>
      new WebhookService(webhookStore, secret).processWebhook(
        {
          deliveryId,
          event: "pull_request",
          signature256: `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`,
        },
        Buffer.from(body),
      );
    try {
      const id = `pr-review:${repo!.id}:12:${headSha}`;
      const readReviewEvent = async () => {
        const [row] = await db
          .select()
          .from(outboxEvents)
          .where(eq(outboxEvents.idempotencyKey, id));
        return row;
      };
      await expect(
        redeliver({
          withTransaction: <T>(run: (tx: WebhookTransaction) => Promise<T>) =>
            repository.withTransaction(async (tx) => {
              await run(tx);
              throw new Error("Simulated failure before commit");
            }),
        }),
      ).rejects.toThrow("Simulated failure before commit");
      expect(await readReviewEvent()).toBeUndefined();
      const outcomes = await Promise.all([redeliver(), redeliver()]);
      expect(outcomes).toEqual(
        expect.arrayContaining([{ status: "duplicate" }, { status: "processed", enqueued: true }]),
      );
      expect(await readReviewEvent()).toMatchObject({ status: "pending", attempts: 0 });
      const acceptedIds = new Set<string>();
      const send = vi.fn(async (event: { id: string }) => {
        if (event.id === id && !acceptedIds.has(id)) {
          acceptedIds.add(id);
          throw new Error("Response lost after acceptance");
        }
        acceptedIds.add(event.id);
      });
      const recovery = new OutboxDispatcher(db, send);
      await Promise.all([recovery.dispatchBatch(), recovery.dispatchBatch()]);
      expect(await readReviewEvent()).toMatchObject({
        status: "pending",
        attempts: 1,
        lastError: "INNGEST_SEND_FAILED",
      });
      await db
        .update(outboxEvents)
        .set({ availableAt: sql`now()` })
        .where(and(eq(outboxEvents.idempotencyKey, id), eq(outboxEvents.status, "pending")));
      await recovery.dispatchBatch();
      expect(await readReviewEvent()).toMatchObject({
        status: "dispatched",
        attempts: 2,
        lastError: null,
      });
      expect(send.mock.calls.filter(([event]) => event.id === id)).toHaveLength(2);
      expect(acceptedIds.has(id)).toBe(true);
    } finally {
      await db.delete(webhookDeliveries).where(eq(webhookDeliveries.deliveryId, deliveryId));
    }
  });
});
