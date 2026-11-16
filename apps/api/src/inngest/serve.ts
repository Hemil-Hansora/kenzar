import { serve } from "inngest/hono";
import { inngest } from "./client";
import { functions } from "./functions";

/** Hono middleware exposing GET/POST /api/inngest for the Inngest dev server. */
export const inngestHandler = serve({ client: inngest, functions });
