import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";

/**
 * Generation-only config for `better-auth generate` (schema emission).
 * Passes a dummy db — the CLI only needs the drizzle adapter + provider to
 * emit the schema file; it never connects. The runtime config lives in
 * ./index.ts and uses the real Drizzle client against the schema generated
 * into packages/db/src/schema/auth.ts.
 */
export const auth = betterAuth({
  database: drizzleAdapter(undefined as never, { provider: "pg" }),
});
