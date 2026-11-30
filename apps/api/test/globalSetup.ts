import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import EmbeddedPostgres from "embedded-postgres";
import type { GlobalSetupContext } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    pg: { port: number; user: string; password: string; template: string };
  }
}

/**
 * pnpm does not run @embedded-postgres/<platform>'s postinstall (it is not in onlyBuiltDependencies),
 * so the dylib symlinks listed in native/pg-symlinks.json may be missing. Recreate them idempotently.
 */
function hydrateSymlinks() {
  try {
    const entry = fs.realpathSync(fileURLToPath(import.meta.resolve("embedded-postgres")));
    const nm = path.resolve(path.dirname(entry), "..", "..");
    const pkg = fs.realpathSync(path.join(nm, "@embedded-postgres", `${process.platform}-${process.arch}`));
    const file = path.join(pkg, "native", "pg-symlinks.json");
    if (!fs.existsSync(file)) return;
    const links = JSON.parse(fs.readFileSync(file, "utf8")) as { source: string; target: string }[];
    for (const { source, target } of links) {
      const t = path.join(pkg, target);
      if (fs.existsSync(t)) continue;
      try {
        fs.symlinkSync(path.relative(path.dirname(t), path.join(pkg, source)), t);
      } catch {
        /* ignore races */
      }
    }
  } catch {
    /* best effort */
  }
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
    srv.on("error", reject);
  });
}

export default async function setup({ provide }: GlobalSetupContext) {
  hydrateSymlinks();
  const port = await freePort();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stewra-pg-"));
  fs.rmSync(dir, { recursive: true, force: true }); // initdb wants to create it
  const user = "postgres";
  const password = "postgres";
  const pg = new EmbeddedPostgres({ databaseDir: dir, port, user, password, persistent: false, onLog: () => {}, onError: () => {} });
  await pg.initialise();
  await pg.start();
  const template = "stewra_template";
  await pg.createDatabase(template);
  const here = path.dirname(fileURLToPath(import.meta.url));
  const migrationsDir = path.resolve(here, "..", "prisma", "migrations");
  const client = pg.getPgClient(template);
  await client.connect();
  for (const d of fs.readdirSync(migrationsDir).filter((x) => fs.statSync(path.join(migrationsDir, x)).isDirectory()).sort()) {
    await client.query(fs.readFileSync(path.join(migrationsDir, d, "migration.sql"), "utf8"));
  }
  await client.end();
  provide("pg", { port, user, password, template });
  return async () => {
    await pg.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  };
}
