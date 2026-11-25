import { serve } from "inngest/hono";
import type { OutboxDispatcher } from "../outbox/dispatcher";
import { inngest } from "./client";
import { createFunctions } from "./functions";

export function createInngestHandler(dispatcher: OutboxDispatcher) {
  return serve({ client: inngest, functions: createFunctions(dispatcher) });
}
