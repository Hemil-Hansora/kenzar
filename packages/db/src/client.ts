import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "./schema";

export type Database = ReturnType<typeof drizzle<typeof schema>>;
export type DatabaseTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

/**
 * Creates a Drizzle client bound to a connection pool.
 *
 * The URL is passed in (never read from process.env here) so the package stays
 * config-free and every caller decides its own environment handling.
 */
export function createDb(
  url: string,
  poolOptions: { max?: number } = {},
): {
  db: Database;
  close: () => Promise<void>;
} {
  const pool = new pg.Pool({
    connectionString: url,
    max: poolOptions.max ?? 10,
  });

  const db = drizzle(pool, { schema });

  return {
    db,
    close: () => pool.end(),
  };
}
