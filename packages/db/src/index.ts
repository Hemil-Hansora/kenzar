export { createDb, type Database, type DatabaseTransaction } from "./client";
export * from "./schema";
// Re-export the drizzle operators we use so apps never depend on drizzle-orm
// directly — this package is the single data-access entry point. This also
// guarantees one drizzle type instance for our code even when other packages
// (better-auth) resolve their own copy.
export { eq, ne, and, or, not, sql, asc, desc, count, gt, inArray, isNull } from "drizzle-orm";
