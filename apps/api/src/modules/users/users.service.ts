import type { User } from "@repo/db";
import type {
  CreateUserInput,
  ListUsersQuery,
  PageMeta,
  UpdateUserInput,
  UserDto,
} from "@repo/shared";
import { NotFoundError } from "../../core/errors";
import type { UsersRepository } from "./users.repository";

/**
 * Business logic only. Knows nothing about HTTP (no Context, no status codes)
 * and nothing about Drizzle — it depends solely on the UsersRepository
 * interface, so tests can inject an in-memory fake.
 */
export class UsersService {
  constructor(private readonly repository: UsersRepository) {}

  /** Maps a DB row (Date timestamps) to the wire DTO (ISO strings). */
  private toDto(row: User): UserDto {
    return {
      id: row.id,
      email: row.email,
      name: row.name,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async createUser(input: CreateUserInput): Promise<UserDto> {
    const row = await this.repository.create(input);
    return this.toDto(row);
  }

  async getUser(id: string): Promise<UserDto> {
    const row = await this.repository.findById(id);
    if (!row) {
      throw new NotFoundError("User not found");
    }
    return this.toDto(row);
  }

  async listUsers(query: ListUsersQuery): Promise<{ items: UserDto[]; meta: PageMeta }> {
    const { items, total } = await this.repository.list({
      page: query.page,
      limit: query.limit,
    });
    return {
      items: items.map((row) => this.toDto(row)),
      meta: { page: query.page, limit: query.limit, total },
    };
  }

  async updateUser(id: string, input: UpdateUserInput): Promise<UserDto> {
    const row = await this.repository.update(id, input);
    if (!row) {
      throw new NotFoundError("User not found");
    }
    return this.toDto(row);
  }

  async deleteUser(id: string): Promise<void> {
    const deleted = await this.repository.remove(id);
    if (!deleted) {
      throw new NotFoundError("User not found");
    }
  }
}
