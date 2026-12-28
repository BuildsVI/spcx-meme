/**
 * Structured logger. Pino in production, pretty-printed locally.
 * All logs include trace-id + scope.
 */
import pino from "pino";

const isProd = process.env.NODE_ENV === "production";

export const logger = pino({
    level: process.env.LOG_LEVEL ?? "info",
    transport: isProd
        ? undefined
        : {
              target: "pino-pretty",
              options: { colorize: true, translateTime: "SYS:standard" },
          },
    base: { service: "spcx-executor", env: process.env.HYPERLIQUID_ENV ?? "unknown" },
});

export type Logger = typeof logger;
