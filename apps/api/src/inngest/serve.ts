import type { Database } from "@repo/db";
import type { GitHubInstallationClient } from "../github/installation/client";
import { serve } from "inngest/hono";
import type { OutboxDispatcher } from "../outbox/dispatcher";
import { inngest } from "./client";
import { createFunctions } from "./functions";

export function createInngestHandler(
  dispatcher: OutboxDispatcher,
  db: Database,
  github?: GitHubInstallationClient,
) {
  return serve({ client: inngest, functions: createFunctions(dispatcher, db, github) });
}
