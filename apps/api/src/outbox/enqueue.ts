import { outboxEvents, type DatabaseTransaction, type NewOutboxEvent } from "@repo/db";

export type OutboxInsert = Pick<NewOutboxEvent, "eventName" | "payload" | "idempotencyKey">;

export async function enqueueOutboxEvent(
  tx: DatabaseTransaction,
  event: OutboxInsert,
): Promise<boolean> {
  const rows = await tx
    .insert(outboxEvents)
    .values(event)
    .onConflictDoNothing({ target: outboxEvents.idempotencyKey })
    .returning({ id: outboxEvents.id });
  return rows.length > 0;
}
