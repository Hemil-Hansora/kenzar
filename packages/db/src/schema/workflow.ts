import { sql } from "drizzle-orm";
import { check, index, integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { githubInstallations, repositories } from "./github";

/**
 * Webhook intake and workflow tables (docs/DATABASE.md §7).
 *
 * Never store full webhook bodies in webhook_deliveries, and never put source
 * code, credentials, or full webhook payloads in outbox event payloads — IDs
 * and small metadata only.
 */

export const webhookDeliveries = pgTable(
  "webhook_deliveries",
  {
    deliveryId: text("delivery_id").primaryKey(),
    installationId: uuid("installation_id").references(() => githubInstallations.id),
    repositoryId: uuid("repository_id").references(() => repositories.id),
    event: text("event").notNull(),
    action: text("action"),
    status: text("status").notNull().default("received"),
    errorCode: text("error_code"),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
  },
  (t) => [
    check(
      "webhook_deliveries_status_check",
      sql`${t.status} in ('received', 'processed', 'ignored', 'failed')`,
    ),
  ],
);

export const outboxEvents = pgTable(
  "outbox_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    eventName: text("event_name").notNull(),
    payload: jsonb("payload").notNull(),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    status: text("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    availableAt: timestamp("available_at", { withTimezone: true }).notNull().defaultNow(),
    dispatchedAt: timestamp("dispatched_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("outbox_events_status_check", sql`${t.status} in ('pending', 'dispatched', 'failed')`),
    // Supports the dispatcher's due-row claim (FOR UPDATE SKIP LOCKED on
    // pending rows with available_at <= now).
    index("outbox_events_status_available_at_idx").on(t.status, t.availableAt),
  ],
);

export type WebhookDelivery = typeof webhookDeliveries.$inferSelect;
export type NewWebhookDelivery = typeof webhookDeliveries.$inferInsert;
export type OutboxEvent = typeof outboxEvents.$inferSelect;
export type NewOutboxEvent = typeof outboxEvents.$inferInsert;
