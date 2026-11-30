import { loadConfig, loadDotEnv } from "./config.js";
import { buildApp } from "./app.js";
import { createLogger } from "./lib/logger.js";

async function main() {
  loadDotEnv();
  const config = loadConfig();
  const log = createLogger(config.logLevel);
  const { app, shutdown } = await buildApp({ config, logger: log });
  await app.listen({ port: config.port, host: config.host });
  log.info({ port: config.port, mode: config.mode }, "STEWRA API listening");
  let closing = false;
  const stop = async (sig: string) => {
    if (closing) return;
    closing = true;
    log.info({ sig }, "shutting down");
    await shutdown();
    process.exit(0);
  };
  process.on("SIGINT", () => void stop("SIGINT"));
  process.on("SIGTERM", () => void stop("SIGTERM"));
}

main().catch((err) => {
  // never print env / secrets: only the message
  console.error("Fatal:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
