import { z } from "zod";

/**
 * Webhook intake contracts (docs/GITHUB_INTEGRATION.md §3–4).
 *
 * These describe only the small set of GitHub webhook fields the intake needs
 * for routing, deduplication, and ID-only outbox payloads. Full webhook bodies
 * are never stored; schemas here enforce that we only read what we persist.
 */

/** Events the intake accepts; everything else is recorded and ignored. */
export const WEBHOOK_EVENTS = [
  "installation",
  "installation_repositories",
  "pull_request",
  "push",
] as const;
export type WebhookEventName = (typeof WEBHOOK_EVENTS)[number];

/** Outbox event names written by the intake (IDs and small metadata only). */
export const OUTBOX_EVENTS = {
  prReviewRequested: "pr.review.requested",
  repoIndexRequested: "repository.index.requested",
} as const;

/** Required GitHub headers, as seen after HTTP lowercasing. */
export const webhookHeadersSchema = z.object({
  deliveryId: z.string().min(1).max(64),
  // Deliberately not an enum here: unknown event names must be ACCEPTED with
  // 200 + ignored (docs/GITHUB_INTEGRATION.md §3), not rejected with 400.
  event: z.string().min(1).max(64),
  signature256: z.string().regex(/^sha256=[0-9a-f]{64}$/, "expected sha256=<hex>"),
});
export type WebhookHeaders = z.output<typeof webhookHeadersSchema>;

/** Raw headers exactly as delivered; the service narrows them via the schema. */
export type RawWebhookHeaders = {
  deliveryId?: string | undefined;
  event?: string | undefined;
  signature256?: string | undefined;
};

/** Shared fragments of the payload schemas below. */
const installationIdSchema = z.object({
  installation: z.object({ id: z.number().int().positive() }),
});

const repositoryIdentitySchema = z.object({
  id: z.number().int().positive(),
  name: z.string().min(1),
  full_name: z.string().regex(/^[\w.-]+\/[\w.-]+$/, "expected owner/name"),
  private: z.boolean(),
  default_branch: z.string().min(1).default("main"),
});

const shaSchema = z.string().regex(/^[0-9a-f]{40}$/i);
const pushRepositorySchema = repositoryIdentitySchema.omit({ name: true, private: true }).extend({
  default_branch: z.string().min(1),
});

const reviewRequestDetails = {
  headSha: shaSchema,
  prNumber: z.number().int().positive().max(2_147_483_647),
  action: z.enum(["opened", "reopened", "ready_for_review", "synchronize"]),
};

export const reviewRequestSchema = z.union([
  z.object({ ...reviewRequestDetails, repositoryId: z.uuid() }),
  z.object({
    ...reviewRequestDetails,
    repositoryGithubId: z.number().int().positive(),
    installationGithubId: z.number().int().positive(),
  }),
]);
export type ReviewRequest = z.output<typeof reviewRequestSchema>;

/** `installation` event: metadata only; owner linking happens in the callback. */
export const installationEventSchema = installationIdSchema.extend({
  action: z.enum(["created", "unsuspend", "suspend", "deleted"]),
  installation: installationIdSchema.shape.installation.extend({
    account: z.object({ login: z.string().min(1), type: z.string().min(1) }),
  }),
});

/** `installation_repositories` event: selected/deselected repositories. */
export const installationRepositoriesEventSchema = installationIdSchema.extend({
  action: z.enum(["added", "removed"]),
  repositories_added: z
    .array(
      repositoryIdentitySchema.extend({
        default_branch: z.string().min(1).optional(),
      }),
    )
    .default([]),
  sender: z.object({ id: z.number().int().positive() }).optional(),
  repositories_removed: z
    .array(repositoryIdentitySchema.omit({ default_branch: true }))
    .default([]),
});

/** `pull_request` event: review-relevant actions only. */
export const pullRequestEventSchema = installationIdSchema.extend({
  action: z.enum(["opened", "reopened", "ready_for_review", "synchronize", "closed"]),
  number: z.number().int().positive(),
  pull_request: z.object({
    draft: z.boolean(),
    head: z.object({ sha: shaSchema }),
  }),
  repository: repositoryIdentitySchema,
});

/** `push` event: only pushes to the default branch cause index refreshes. */
export const pushEventSchema = z.object({
  ref: z.string().min(1),
  after: shaSchema,
  deleted: z.boolean().optional(),
  repository: pushRepositorySchema,
});

export type InstallationEvent = z.output<typeof installationEventSchema>;
export type InstallationRepositoriesEvent = z.output<typeof installationRepositoriesEventSchema>;
export type PullRequestEvent = z.output<typeof pullRequestEventSchema>;
export type PushEvent = z.output<typeof pushEventSchema>;

/**
 * What the intake did with a delivery — returned to GitHub as a small JSON
 * body with HTTP 200 for every accepted (or duplicate) delivery.
 */
export type WebhookOutcome =
  | { status: "processed"; enqueued: boolean }
  | { status: "duplicate" }
  | { status: "ignored"; reason: string };
