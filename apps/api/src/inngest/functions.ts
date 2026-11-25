import type { OutboxDispatcher } from "../outbox/dispatcher";
import { inngest } from "./client";

export function createFunctions(dispatcher: OutboxDispatcher) {
  return [
    inngest.createFunction(
      { id: "p0-noop", triggers: [{ event: "p0/ping" }] },
      async ({ step }) => {
        await step.run("noop", () => "pong");
        return { ok: true };
      },
    ),
    inngest.createFunction(
      {
        id: "dispatch-outbox",
        triggers: [{ cron: "* * * * *" }],
        concurrency: { limit: 1 },
      },
      async ({ step }) => {
        let claimed = 0;
        for (let batch = 0; batch < 10; batch += 1) {
          const result = await step.run(`dispatch-batch-${batch}`, () =>
            dispatcher.dispatchBatch(),
          );
          claimed += result.claimed;
          if (!result.hasMore) break;
        }
        return { claimed };
      },
    ),
  ];
}
