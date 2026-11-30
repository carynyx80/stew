import pino, { type Logger } from "pino";

/** Fields that must never reach logs. */
export const REDACT_PATHS = [
  "req.headers.authorization",
  "req.headers.cookie",
  'res.headers["set-cookie"]',
  "headers.authorization",
  "headers.cookie",
  "privateKey",
  "*.privateKey",
  "*.*.privateKey",
  "COMPANY_WALLET_PRIVATE_KEY",
  "*.COMPANY_WALLET_PRIVATE_KEY",
  "env.COMPANY_WALLET_PRIVATE_KEY",
  "jwtSecret",
  "*.jwtSecret",
  "token",
  "*.token",
];

export function createLogger(level = "info"): Logger {
  return pino({
    level,
    redact: { paths: REDACT_PATHS, censor: "[REDACTED]" },
    base: { svc: "stewra-api" },
  });
}
export type { Logger };
