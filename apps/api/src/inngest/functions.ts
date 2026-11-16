import { inngest } from "./client";

/**
 * P0: a single no-op function proving the dev-server hookup works.
 * Real durable functions (outbox dispatch, indexing, review pipeline) are
 * added in later phases per docs/ARCHITECTURE.md §6.
 */
export const functions = [
  inngest.createFunction({ id: "p0-noop", triggers: [{ event: "p0/ping" }] }, async ({ step }) => {
    await step.run("noop", () => "pong");
    return { ok: true };
  }),
];
