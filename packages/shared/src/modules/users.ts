import { z } from "zod";

/**
 * User module contracts (reference module).
 *
 * NOTE: this is the reference-module DTO, not the Better Auth identity model.
 * When P1 lands, Better Auth owns the real user identity and this module is
 * expected to be removed or repurposed.
 */

/** Wire shape of a user as returned by the API. */
export const userDtoSchema = z.object({
  id: z.uuid(),
  email: z.email(),
  name: z.string(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export type UserDto = z.output<typeof userDtoSchema>;

export const createUserSchema = z.object({
  email: z.email().max(255),
  name: z.string().trim().min(1).max(100),
});

export type CreateUserInput = z.output<typeof createUserSchema>;

export const updateUserSchema = z
  .object({
    email: z.email().max(255).optional(),
    name: z.string().trim().min(1).max(100).optional(),
  })
  .refine((body) => body.email !== undefined || body.name !== undefined, {
    message: "At least one of email or name is required",
  });

export type UpdateUserInput = z.output<typeof updateUserSchema>;

export const userIdParamSchema = z.object({
  id: z.uuid(),
});

export type UserIdParam = z.output<typeof userIdParamSchema>;

export const listUsersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type ListUsersQuery = z.output<typeof listUsersQuerySchema>;
