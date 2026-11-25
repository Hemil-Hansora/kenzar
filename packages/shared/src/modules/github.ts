import { z } from "zod";

export const installUrlSchema = z.object({ url: z.url() });
export const installUrlQuerySchema = z.object({ mode: z.enum(["new", "existing"]).default("new") });
export const repositoryIdSchema = z.object({ id: z.uuid() });
export const repositoryListQuerySchema = z.object({ cursor: z.uuid().optional() });
export const connectedRepositorySchema = z.object({
  id: z.uuid(),
  fullName: z.string(),
  defaultBranch: z.string(),
  isPrivate: z.boolean(),
  isEnabled: z.boolean(),
});
export const repositoryPageSchema = z.object({
  items: z.array(connectedRepositorySchema),
  nextCursor: z.uuid().nullable(),
});
export type ConnectedRepository = z.output<typeof connectedRepositorySchema>;
