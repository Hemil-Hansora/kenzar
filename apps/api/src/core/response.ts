import type { Context } from "hono";
import type { PageMeta } from "@repo/shared";
import type { AppEnv } from "./types";

/** Reads the requestId set by the requestContext middleware. */
function requestIdOf(c: Context<AppEnv>): string {
  return c.get("requestId");
}

/** Success envelope: { success: true, data, requestId }. */
export function ok<T>(c: Context<AppEnv>, data: T, status: 200 | 201 = 200) {
  return c.json({ success: true, data, requestId: requestIdOf(c) }, status);
}

/** Paginated success envelope: adds { meta: { page, limit, total } }. */
export function paginated<T>(c: Context<AppEnv>, data: T[], meta: PageMeta, status: 200 = 200) {
  return c.json({ success: true, data, meta, requestId: requestIdOf(c) }, status);
}
