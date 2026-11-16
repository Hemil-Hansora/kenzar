import { Hono } from "hono";
import { validate } from "../../core/validate";
import { ok, paginated } from "../../core/response";
import type { AppEnv } from "../../core/types";
import {
  createUserSchema,
  listUsersQuerySchema,
  updateUserSchema,
  userIdParamSchema,
} from "@repo/shared";
import type { UsersService } from "./users.service";

/**
 * Controller layer: validates input, delegates to the service, returns the
 * standard envelope. No business logic, no error responses (the error handler
 * middleware owns those).
 */
export function createUsersRoutes(service: UsersService) {
  const routes = new Hono<AppEnv>();

  routes.get("/", validate("query", listUsersQuerySchema), async (c) => {
    const query = c.req.valid("query");
    const { items, meta } = await service.listUsers(query);
    return paginated(c, items, meta);
  });

  routes.post("/", validate("json", createUserSchema), async (c) => {
    const input = c.req.valid("json");
    const user = await service.createUser(input);
    return ok(c, user, 201);
  });

  routes.get("/:id", validate("param", userIdParamSchema), async (c) => {
    const { id } = c.req.valid("param");
    const user = await service.getUser(id);
    return ok(c, user);
  });

  routes.patch(
    "/:id",
    validate("param", userIdParamSchema),
    validate("json", updateUserSchema),
    async (c) => {
      const { id } = c.req.valid("param");
      const input = c.req.valid("json");
      const user = await service.updateUser(id, input);
      return ok(c, user);
    },
  );

  routes.delete("/:id", validate("param", userIdParamSchema), async (c) => {
    const { id } = c.req.valid("param");
    await service.deleteUser(id);
    return ok(c, { id, deleted: true });
  });

  return routes;
}
