import { createAuthClient } from "@repo/auth";

/**
 * Better Auth client for the dashboard. Points at the auth handler mounted at
 * /api/auth/* on the API (:3000); requests are cross-origin, so the API
 * trusts WEB_ORIGIN for CORS and OAuth redirects.
 */
export const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3000";
export const authClient = createAuthClient(apiUrl);
