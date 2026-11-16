import { createAuthClient } from "better-auth/react";

/**
 * Client for the Better Auth handler mounted at /api/auth/* on the API
 * (localhost:3000). The dashboard itself runs on :3001, so requests are
 * cross-origin; the API trusts WEB_ORIGIN for OAuth redirects.
 */
export const authClient = createAuthClient({
  baseURL: "http://localhost:3000",
});
