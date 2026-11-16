import { createAuthClient as createBetterAuthClient } from "better-auth/react";

/**
 * Shared Better Auth React client (the package's default entry — safe for the
 * web bundle; the server side lives behind the `@repo/auth/server` export).
 */
export function createAuthClient(baseURL: string) {
  return createBetterAuthClient({ baseURL });
}

export type AuthClient = ReturnType<typeof createAuthClient>;
