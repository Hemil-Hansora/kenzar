import { asc, eq, sql } from "drizzle-orm";
import type { Database, User } from "@repo/db";
import { users } from "@repo/db";
import { ConflictError } from "../../core/errors";

/**
 * Storage-agnostic repository contract. The service depends on this
 * interface, never on Drizzle — tests can substitute an in-memory fake.
 * `User` is an inferred row type, not a Drizzle runtime object.
 */
export interface UsersRepository {
  create(input: { email: string; name: string }): Promise<User>;
  findById(id: string): Promise<User | null>;
  findByEmail(email: string): Promise<User | null>;
  list(params: { page: number; limit: number }): Promise<{ items: User[]; total: number }>;
  update(id: string, input: { email?: string; name?: string }): Promise<User | null>;
  remove(id: string): Promise<boolean>;
}

/** PostgreSQL unique-violation code. */
const PG_UNIQUE_VIOLATION = "23505";

function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: unknown }).code === PG_UNIQUE_VIOLATION
  );
}

/** Drizzle implementation. Translates driver errors into AppError codes. */
export class DrizzleUsersRepository implements UsersRepository {
  constructor(private readonly db: Database) {}

  async create(input: { email: string; name: string }): Promise<User> {
    try {
      const [row] = await this.db.insert(users).values(input).returning();
      if (!row) {
        throw new Error("Insert returned no row");
      }
      return row;
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictError("Email already in use", { field: "email" });
      }
      throw err;
    }
  }

  async findById(id: string): Promise<User | null> {
    const [row] = await this.db.select().from(users).where(eq(users.id, id)).limit(1);
    return row ?? null;
  }

  async findByEmail(email: string): Promise<User | null> {
    const [row] = await this.db.select().from(users).where(eq(users.email, email)).limit(1);
    return row ?? null;
  }

  async list(params: { page: number; limit: number }): Promise<{ items: User[]; total: number }> {
    const { page, limit } = params;
    const items = await this.db
      .select()
      .from(users)
      .orderBy(asc(users.createdAt), asc(users.id))
      .limit(limit)
      .offset((page - 1) * limit);

    const [countRow] = await this.db.select({ count: sql<number>`count(*)::int` }).from(users);
    return { items, total: countRow?.count ?? 0 };
  }

  async update(id: string, input: { email?: string; name?: string }): Promise<User | null> {
    try {
      const [row] = await this.db
        .update(users)
        .set({ ...input, updatedAt: new Date() })
        .where(eq(users.id, id))
        .returning();
      return row ?? null;
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictError("Email already in use", { field: "email" });
      }
      throw err;
    }
  }

  async remove(id: string): Promise<boolean> {
    const deleted = await this.db.delete(users).where(eq(users.id, id)).returning({ id: users.id });
    return deleted.length > 0;
  }
}
