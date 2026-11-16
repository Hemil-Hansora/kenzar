import { pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

/**
 * Reference module table for the monorepo/module-pattern scaffold.
 *
 * NOTE: This is NOT the Better Auth identity table. When P1 lands, Better Auth
 * generates and owns the real `user` table; this one exists only to exercise
 * the module pattern (repository/service/routes + DTOs) and may be removed then.
 */
export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
