import { Inngest } from "inngest";
import { inngestEnv } from "@repo/env";

/**
 * Inngest client for the modular monolith. Durable background work
 * (indexing, reviews, outbox dispatch) runs through this client; functions
 * live in ./functions. Event payloads must carry IDs and small metadata only —
 * never source code, credentials, or full webhook payloads.
 *
 * Importing inngestEnv validates the INNGEST_* variables at boot.
 */
export const inngest = new Inngest({
  id: "kenzar",
  name: "Kenzar AI PR Reviewer",
  signingKey: inngestEnv.INNGEST_SIGNING_KEY,
  eventKey: inngestEnv.INNGEST_EVENT_KEY,
  fetch: (input, init) => {
    const timeout = AbortSignal.timeout(5_000);
    return fetch(input, {
      ...init,
      signal: init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
    });
  },
});
