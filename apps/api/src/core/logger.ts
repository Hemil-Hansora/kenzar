import pino from "pino";
import { serverEnv } from "@repo/env";

const isProduction = serverEnv.NODE_ENV === "production";

/**
 * Root logger. Every line carries a requestId via the child logger created in
 * the requestContext middleware. JSON in production, pino-pretty in dev/test.
 */
export const logger = pino({
  level: serverEnv.LOG_LEVEL,
  redact: {
    paths: [
      "req.headers.authorization",
      "req.headers.cookie",
      "password",
      "*.password",
      "**.password",
    ],
    censor: "[redacted]",
  },
  ...(isProduction
    ? {}
    : {
        transport: {
          target: "pino-pretty",
          options: { colorize: true, translateTime: "SYS:HH:MM:ss.l" },
        },
      }),
});
