import {
  and,
  asc,
  eq,
  inArray,
  outboxEvents,
  sql,
  type Database,
  type OutboxEvent,
} from "@repo/db";
import { OUTBOX_EVENTS } from "@repo/shared";
import { z } from "zod";

const BATCH_SIZE = 10;
const LEASE_SECONDS = 60;
const MAX_BACKOFF_SECONDS = 15 * 60;
const INSTALLATION_REPO_ID = z.number().int().positive();
const LEGACY_REPOSITORY = z.object({ repositoryGithubId: INSTALLATION_REPO_ID });
const REPOSITORY = z.object({ repositoryId: z.uuid() });
const SHA = z.string().regex(/^[0-9a-f]{40}$/i);
const indexPayload = z.union([
  REPOSITORY.extend({ headSha: SHA.optional() }),
  LEGACY_REPOSITORY.extend({ headSha: SHA.optional() }),
]);
const prDetails = {
  headSha: SHA,
  prNumber: z.number().int().positive(),
  action: z.enum(["opened", "reopened", "ready_for_review", "synchronize"]),
};
const reviewPayload = z.union([
  REPOSITORY.extend(prDetails),
  LEGACY_REPOSITORY.extend({ ...prDetails, installationGithubId: INSTALLATION_REPO_ID }),
]);
type WorkflowEvent = {
  id: string;
  name: (typeof OUTBOX_EVENTS)[keyof typeof OUTBOX_EVENTS];
  data: z.output<typeof indexPayload> | z.output<typeof reviewPayload>;
};

function createEvent(row: OutboxEvent): WorkflowEvent | undefined {
  const name = row.eventName;
  if (name !== OUTBOX_EVENTS.repoIndexRequested && name !== OUTBOX_EVENTS.prReviewRequested) return;
  const schema = name === OUTBOX_EVENTS.repoIndexRequested ? indexPayload : reviewPayload;
  const payload = schema.safeParse(row.payload);
  return payload.success ? { id: row.idempotencyKey, name, data: payload.data } : undefined;
}

export class OutboxDispatcher {
  constructor(
    private readonly db: Database,
    private readonly send: (event: WorkflowEvent) => Promise<unknown>,
  ) {}

  async dispatchBatch() {
    const claimed = await this.db.transaction(async (tx) => {
      const due = await tx
        .select({ id: outboxEvents.id })
        .from(outboxEvents)
        .where(and(eq(outboxEvents.status, "pending"), sql`${outboxEvents.availableAt} <= now()`))
        .orderBy(asc(outboxEvents.availableAt), asc(outboxEvents.id))
        .limit(BATCH_SIZE)
        .for("update", { skipLocked: true });
      if (due.length === 0) return [];
      return tx
        .update(outboxEvents)
        .set({
          attempts: sql`${outboxEvents.attempts} + 1`,
          availableAt: sql`now() + ${LEASE_SECONDS} * interval '1 second'`,
        })
        .where(
          inArray(
            outboxEvents.id,
            due.map((row) => row.id),
          ),
        )
        .returning();
    });

    await Promise.all(claimed.map((row) => this.dispatch(row)));
    return { claimed: claimed.length, hasMore: claimed.length === BATCH_SIZE };
  }

  private async dispatch(row: OutboxEvent) {
    // Attempts fence late completions from a worker whose lease was reclaimed.
    const claim = and(eq(outboxEvents.id, row.id), eq(outboxEvents.attempts, row.attempts));
    const event = createEvent(row);
    if (!event) {
      await this.db
        .update(outboxEvents)
        .set({ status: "failed", lastError: "INVALID_OUTBOX_EVENT" })
        .where(claim);
      return;
    }

    try {
      await this.send(event);
    } catch {
      const delaySeconds = Math.min(MAX_BACKOFF_SECONDS, 5 * 2 ** Math.min(row.attempts - 1, 10));
      await this.db
        .update(outboxEvents)
        .set({
          lastError: "INNGEST_SEND_FAILED",
          availableAt: sql`now() + ${delaySeconds} * interval '1 second'`,
        })
        .where(claim);
      return;
    }

    await this.db
      .update(outboxEvents)
      .set({ status: "dispatched", dispatchedAt: sql`now()`, lastError: null })
      .where(claim);
  }
}
