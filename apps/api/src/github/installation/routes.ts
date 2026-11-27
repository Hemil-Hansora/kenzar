import { randomBytes, timingSafeEqual } from "node:crypto";
import { Hono, type Context } from "hono";
import { deleteCookie, getSignedCookie, setSignedCookie } from "hono/cookie";
import { HTTPException } from "hono/http-exception";
import {
  installUrlQuerySchema,
  installUrlSchema,
  repositoryIdSchema,
  repositoryListQuerySchema,
} from "@repo/shared";
import { z } from "zod";
import { ForbiddenError, UnauthorizedError } from "../../core/errors";
import { ok } from "../../core/response";
import type { AppEnv } from "../../core/types";
import { validate } from "../../core/validate";
import type { GitHubInstallationClient } from "./client";
import type { InstallationRepository } from "./repository";

const FLOW_PATH = "/api/v1/github";
const FLOW_COOKIE = "kenzar_github_install";
const FLOW_TTL_SECONDS = 15 * 60;
const flowBase = z.object({ state: z.base64url().length(43), expiresAt: z.number() });
const installationIdSchema = z
  .string()
  .regex(/^\d+$/)
  .transform(Number)
  .pipe(z.number().int().positive());
const flowSchema = z.discriminatedUnion("phase", [
  flowBase.extend({ phase: z.literal("setup") }),
  flowBase.extend({
    phase: z.literal("authorize"),
    installationId: z.number().int().positive().optional(),
    verifier: z.base64url().length(43),
  }),
]);
const setupQuery = flowBase.pick({ state: true }).extend({
  installation_id: installationIdSchema,
  setup_action: z.enum(["install", "update"]),
});
const authorizeQuery = flowBase.pick({ state: true }).extend({ code: z.string().min(1).max(255) });

type Flow = z.output<typeof flowSchema>;
type Session = { user: { id: string }; session: { id: string } };

export function createInstallationRoutes(deps: {
  getSession: (headers: Headers) => Promise<Session | null>;
  repository: Pick<
    InstallationRepository,
    "requireGitHubAccount" | "connect" | "list" | "setEnabled"
  >;
  github: Pick<GitHubInstallationClient, "installUrl" | "authorizationUrl" | "verify"> | undefined;
  secret: string;
  apiUrl: string;
  webOrigin: string;
  afterConnect: () => void;
}) {
  const routes = new Hono<AppEnv>();
  const cookieOptions = {
    path: FLOW_PATH,
    secure: new URL(deps.apiUrl).protocol === "https:",
  } as const;
  const signKey = (session: Session) => `${deps.secret}:github-install:${session.session.id}`;

  async function requireSession(c: Context<AppEnv>) {
    const session = await deps.getSession(c.req.raw.headers);
    if (!session) throw new UnauthorizedError();
    return session;
  }

  function requireWebOrigin(c: Context<AppEnv>) {
    if (c.req.header("origin") !== new URL(deps.webOrigin).origin) throw new ForbiddenError();
  }

  function requireGitHub() {
    if (!deps.github)
      throw new HTTPException(503, { message: "GitHub App installation is not configured." });
    return deps.github;
  }

  async function setFlow(c: Context<AppEnv>, session: Session, flow: Flow) {
    await setSignedCookie(c, FLOW_COOKIE, JSON.stringify(flow), signKey(session), {
      ...cookieOptions,
      httpOnly: true,
      sameSite: "Lax",
      maxAge: FLOW_TTL_SECONDS,
    });
  }

  async function readFlow(c: Context<AppEnv>, session: Session, state: string) {
    const raw = await getSignedCookie(c, signKey(session), FLOW_COOKIE);
    if (!raw)
      throw new ForbiddenError("Installation session expired. Start again from the dashboard.");
    const flow = flowSchema.safeParse(JSON.parse(raw));
    if (
      !flow.success ||
      flow.data.expiresAt <= Date.now() ||
      !timingSafeEqual(Buffer.from(flow.data.state), Buffer.from(state))
    ) {
      throw new ForbiddenError("Invalid installation state. Start again from the dashboard.");
    }
    return flow.data;
  }

  routes.use("/github/*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    c.header("Referrer-Policy", "no-referrer");
    await next();
  });

  async function startAuthorization(
    c: Context<AppEnv>,
    session: Session,
    expiresAt: number,
    installationId?: number,
  ) {
    const github = requireGitHub();
    const state = randomBytes(32).toString("base64url");
    const verifier = randomBytes(32).toString("base64url");
    await setFlow(c, session, { phase: "authorize", expiresAt, installationId, state, verifier });
    return github.authorizationUrl(state, verifier);
  }

  routes.get("/github/install-url", validate("query", installUrlQuerySchema), async (c) => {
    const session = await requireSession(c);
    await deps.repository.requireGitHubAccount(session.user.id);
    const expiresAt = Date.now() + FLOW_TTL_SECONDS * 1000;
    if (c.req.valid("query").mode === "existing") {
      const url = await startAuthorization(c, session, expiresAt);
      return ok(c, installUrlSchema.parse({ url }));
    }
    const state = randomBytes(32).toString("base64url");
    const url = await requireGitHub().installUrl(state);
    await setFlow(c, session, { phase: "setup", state, expiresAt });
    return ok(c, installUrlSchema.parse({ url }));
  });

  routes.get("/github/setup", validate("query", setupQuery), async (c) => {
    const session = await requireSession(c);
    const query = c.req.valid("query");
    const flow = await readFlow(c, session, query.state);
    if (flow.phase !== "setup") throw new ForbiddenError("Invalid installation step.");
    return c.redirect(await startAuthorization(c, session, flow.expiresAt, query.installation_id));
  });

  routes.get("/github/callback", validate("query", authorizeQuery), async (c) => {
    const session = await requireSession(c);
    const { state, code } = c.req.valid("query");
    const flow = await readFlow(c, session, state);
    if (flow.phase !== "authorize") throw new ForbiddenError("Invalid installation step.");
    deleteCookie(c, FLOW_COOKIE, cookieOptions);
    const githubUserId = await deps.repository.requireGitHubAccount(session.user.id);
    const installation = await requireGitHub().verify({
      installationId: flow.installationId,
      githubUserId,
      code,
      verifier: flow.verifier,
    });
    await deps.repository.connect(session.user.id, installation);
    deps.afterConnect();
    return c.redirect(deps.webOrigin);
  });

  routes.get("/repositories", validate("query", repositoryListQuerySchema), async (c) => {
    const session = await requireSession(c);
    c.header("Cache-Control", "no-store");
    return ok(c, await deps.repository.list(session.user.id, c.req.valid("query").cursor));
  });

  for (const action of ["enable", "disable"] as const) {
    routes.post(`/repositories/:id/${action}`, validate("param", repositoryIdSchema), async (c) => {
      const session = await requireSession(c);
      requireWebOrigin(c);
      const result = await deps.repository.setEnabled(
        session.user.id,
        c.req.valid("param").id,
        action === "enable",
      );
      return ok(c, result);
    });
  }

  return routes;
}
