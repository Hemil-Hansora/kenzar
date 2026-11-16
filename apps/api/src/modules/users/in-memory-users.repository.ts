import { ConflictError } from "../../core/errors";
import type { User } from "@repo/db";
import type { UsersRepository } from "./users.repository";

/**
 * In-memory UsersRepository for unit tests. Mirrors the real implementation's
 * behavior contract, including unique-email conflicts (same error class,
 * message, and details), so the service under test behaves identically.
 */
export class InMemoryUsersRepository implements UsersRepository {
  private rows: User[] = [];
  private tick = 0;

  private nextTimestamp(): Date {
    // Strictly increasing so list ordering is deterministic across inserts.
    this.tick += 1;
    return new Date(Date.UTC(2026, 0, 1, 0, 0, 0, this.tick));
  }

  async create(input: { email: string; name: string }): Promise<User> {
    if (this.rows.some((row) => row.email === input.email)) {
      throw new ConflictError("Email already in use", { field: "email" });
    }
    const now = this.nextTimestamp();
    const row: User = { id: crypto.randomUUID(), ...input, createdAt: now, updatedAt: now };
    this.rows.push(row);
    return row;
  }

  async findById(id: string): Promise<User | null> {
    return this.rows.find((row) => row.id === id) ?? null;
  }

  async findByEmail(email: string): Promise<User | null> {
    return this.rows.find((row) => row.email === email) ?? null;
  }

  async list(params: { page: number; limit: number }): Promise<{ items: User[]; total: number }> {
    const sorted = this.rows.toSorted((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    return {
      items: sorted.slice((params.page - 1) * params.limit, params.page * params.limit),
      total: sorted.length,
    };
  }

  async update(id: string, input: { email?: string; name?: string }): Promise<User | null> {
    const row = this.rows.find((candidate) => candidate.id === id);
    if (!row) {
      return null;
    }
    if (input.email !== undefined && input.email !== row.email) {
      if (this.rows.some((other) => other.email === input.email)) {
        throw new ConflictError("Email already in use", { field: "email" });
      }
    }
    Object.assign(row, input, { updatedAt: this.nextTimestamp() });
    return row;
  }

  async remove(id: string): Promise<boolean> {
    const index = this.rows.findIndex((row) => row.id === id);
    if (index === -1) {
      return false;
    }
    this.rows.splice(index, 1);
    return true;
  }
}
