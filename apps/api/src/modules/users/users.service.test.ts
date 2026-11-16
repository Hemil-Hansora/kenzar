import { describe, expect, it } from "vitest";
import { UsersService } from "./users.service";
import { InMemoryUsersRepository } from "./in-memory-users.repository";
import { ConflictError, NotFoundError } from "../../core/errors";

const service = () => new UsersService(new InMemoryUsersRepository());

describe("UsersService", () => {
  describe("createUser", () => {
    it("creates a user and maps the row to the wire DTO", async () => {
      const dto = await service().createUser({ email: "alice@example.com", name: "Alice" });

      expect(dto.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(dto.email).toBe("alice@example.com");
      expect(dto.name).toBe("Alice");
      expect(dto.createdAt).toBe(dto.updatedAt);
      expect(() => new Date(dto.createdAt)).not.toThrow();
    });

    it("throws ConflictError on duplicate email", async () => {
      const users = service();
      await users.createUser({ email: "alice@example.com", name: "Alice" });

      await expect(
        users.createUser({ email: "alice@example.com", name: "Alice Again" }),
      ).rejects.toMatchObject({
        name: "ConflictError",
        code: "CONFLICT",
        status: 409,
        details: { field: "email" },
      });
    });
  });

  describe("getUser", () => {
    it("returns the user DTO", async () => {
      const users = service();
      const created = await users.createUser({ email: "a@example.com", name: "A" });

      const found = await users.getUser(created.id);
      expect(found.email).toBe("a@example.com");
    });

    it("throws NotFoundError for an unknown id", async () => {
      await expect(service().getUser("00000000-0000-0000-0000-000000000000")).rejects.toMatchObject(
        { name: "NotFoundError", code: "NOT_FOUND", status: 404 },
      );
    });
  });

  describe("listUsers", () => {
    it("returns paginated items and meta", async () => {
      const users = service();
      for (const email of ["a@example.com", "b@example.com", "c@example.com"]) {
        await users.createUser({ email, name: email });
      }

      const page1 = await users.listUsers({ page: 1, limit: 2 });
      expect(page1.items).toHaveLength(2);
      expect(page1.meta).toEqual({ page: 1, limit: 2, total: 3 });
      expect(page1.items.map((u) => u.email)).toEqual(["a@example.com", "b@example.com"]);

      const page2 = await users.listUsers({ page: 2, limit: 2 });
      expect(page2.items.map((u) => u.email)).toEqual(["c@example.com"]);
    });

    it("returns an empty page beyond the data", async () => {
      const page = await service().listUsers({ page: 5, limit: 10 });
      expect(page.items).toEqual([]);
      expect(page.meta).toEqual({ page: 5, limit: 10, total: 0 });
    });
  });

  describe("updateUser", () => {
    it("updates fields and bumps updatedAt", async () => {
      const users = service();
      const created = await users.createUser({ email: "a@example.com", name: "A" });

      const updated = await users.updateUser(created.id, { name: "A2" });
      expect(updated.name).toBe("A2");
      expect(updated.updatedAt).not.toBe(created.updatedAt);
      expect(updated.email).toBe("a@example.com");
    });

    it("throws ConflictError when updating to an existing email", async () => {
      const users = service();
      await users.createUser({ email: "a@example.com", name: "A" });
      const other = await users.createUser({ email: "b@example.com", name: "B" });

      await expect(users.updateUser(other.id, { email: "a@example.com" })).rejects.toBeInstanceOf(
        ConflictError,
      );
    });

    it("throws NotFoundError for an unknown id", async () => {
      await expect(
        service().updateUser("00000000-0000-0000-0000-000000000000", { name: "X" }),
      ).rejects.toBeInstanceOf(NotFoundError);
    });
  });

  describe("deleteUser", () => {
    it("deletes an existing user", async () => {
      const users = service();
      const created = await users.createUser({ email: "a@example.com", name: "A" });

      await users.deleteUser(created.id);
      await expect(users.getUser(created.id)).rejects.toBeInstanceOf(NotFoundError);
    });

    it("throws NotFoundError when deleting twice", async () => {
      const users = service();
      const created = await users.createUser({ email: "a@example.com", name: "A" });
      await users.deleteUser(created.id);

      await expect(users.deleteUser(created.id)).rejects.toBeInstanceOf(NotFoundError);
    });
  });
});
