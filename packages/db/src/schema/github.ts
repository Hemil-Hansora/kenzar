import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

/**
 * GitHub App installations, repositories, and repository settings
 * (docs/DATABASE.md §3).
 *
 * `owner_user_id` references the Better Auth `user` table, which is generated
 * in P1; the FK constraint is added by a later migration once that schema
 * exists. Keep credentials out of these tables.
 */

export const githubInstallations = pgTable(
  "github_installations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerUserId: text("owner_user_id").notNull(),
    githubInstallationId: bigint("github_installation_id", { mode: "number" }).notNull().unique(),
    accountLogin: text("account_login").notNull(),
    accountType: text("account_type").notNull(),
    status: text("status").notNull().default("active"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    disconnectedAt: timestamp("disconnected_at", { withTimezone: true }),
  },
  (t) => [
    check(
      "github_installations_status_check",
      sql`${t.status} in ('active', 'suspended', 'deleted')`,
    ),
  ],
);

export const repositories = pgTable(
  "repositories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    installationId: uuid("installation_id")
      .notNull()
      .references((): AnyPgColumn => githubInstallations.id),
    githubRepoId: bigint("github_repo_id", { mode: "number" }).notNull().unique(),
    owner: text("owner").notNull(),
    name: text("name").notNull(),
    fullName: text("full_name").notNull().unique(),
    defaultBranch: text("default_branch").notNull().default("main"),
    isPrivate: boolean("is_private").notNull().default(true),
    isEnabled: boolean("is_enabled").notNull().default(false),
    // FK to index_generations is added in P4 when that table exists
    // (docs/DATABASE.md §3 explicitly allows deferring it).
    activeIndexGenerationId: uuid("active_index_generation_id"),
    indexStatus: text("index_status").notNull().default("pending"),
    indexError: text("index_error"),
    connectedAt: timestamp("connected_at", { withTimezone: true }).notNull().defaultNow(),
    disconnectedAt: timestamp("disconnected_at", { withTimezone: true }),
    deletionStatus: text("deletion_status"),
  },
  (t) => [
    check(
      "repositories_index_status_check",
      sql`${t.indexStatus} in ('pending', 'indexing', 'ready', 'failed')`,
    ),
    check(
      "repositories_deletion_status_check",
      sql`${t.deletionStatus} is null or ${t.deletionStatus} in ('pending', 'running', 'done', 'failed')`,
    ),
    index("repositories_installation_id_idx").on(t.installationId),
  ],
);

export const repositorySettings = pgTable(
  "repository_settings",
  {
    repositoryId: uuid("repository_id")
      .primaryKey()
      .references(() => repositories.id),
    enabledCategories: jsonb("enabled_categories")
      .notNull()
      .default(sql`'["bug", "security", "performance", "maintainability", "testing"]'::jsonb`),
    minPublishSeverity: text("min_publish_severity").notNull().default("medium"),
    mergeBlockingSeverity: text("merge_blocking_severity").notNull().default("critical"),
    confidenceHigh: numeric("confidence_high", { precision: 4, scale: 3 })
      .notNull()
      .default("0.850"),
    confidenceMedium: numeric("confidence_medium", { precision: 4, scale: 3 })
      .notNull()
      .default("0.700"),
    autoReview: boolean("auto_review").notNull().default(true),
    ignoredPaths: jsonb("ignored_paths")
      .notNull()
      .default(sql`'[]'::jsonb`),
    customInstructions: text("custom_instructions"),
    version: integer("version").notNull().default(1),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      "repository_settings_confidence_check",
      sql`${t.confidenceMedium} >= 0 and ${t.confidenceMedium} <= ${t.confidenceHigh} and ${t.confidenceHigh} <= 1`,
    ),
  ],
);

export type GithubInstallation = typeof githubInstallations.$inferSelect;
export type NewGithubInstallation = typeof githubInstallations.$inferInsert;
export type Repository = typeof repositories.$inferSelect;
export type NewRepository = typeof repositories.$inferInsert;
export type RepositorySettings = typeof repositorySettings.$inferSelect;
export type NewRepositorySettings = typeof repositorySettings.$inferInsert;
