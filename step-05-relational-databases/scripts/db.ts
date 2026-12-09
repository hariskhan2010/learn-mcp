// Shared helpers for the database scripts (migrate, seed) and the test setup.
// These run in Node on your computer, never in the Worker.
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";

const stepDir = join(import.meta.dirname, "..");

/** Reads KEY=value lines from .dev.vars, the git-ignored file that holds local secrets. */
export function readDevVars(): Record<string, string> {
  const file = join(stepDir, ".dev.vars");
  if (!existsSync(file)) return {};
  const vars: Record<string, string> = {};
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (match && match[2]) vars[match[1]] = match[2].replace(/^["']|["']$/g, "");
  }
  return vars;
}

/** The connection string from the environment first, then .dev.vars. Never printed. */
export function connectionString(name: "DATABASE_URL" | "TEST_DATABASE_URL"): string {
  const value = process.env[name] ?? readDevVars()[name];
  if (!value) throw new Error(`${name} is not set. Put it in .dev.vars (see .dev.vars.example).`);
  return value;
}

/** The host part only, safe to print, so you can see which branch a script is talking to. */
export const hostOf = (url: string) => new URL(url).host;

export async function connect(url: string): Promise<pg.Client> {
  const client = new pg.Client({ connectionString: url });
  // A dropped connection is reported, not thrown later as an unhandled error.
  client.on("error", (err) => console.error("Postgres connection error:", err.message));
  await client.connect();
  return client;
}

/**
 * Applies every file in db/migrations/ that hasn't run yet, in name order, each in its own
 * transaction, and records it in schema_migrations. A failed file is rolled back completely
 * and stops the run, so the database is never left half-migrated.
 */
export async function migrate(client: pg.Client, log: (line: string) => void = console.log): Promise<string[]> {
  await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name       text PRIMARY KEY,
    applied_at timestamptz NOT NULL DEFAULT now()
  )`);
  const done = new Set((await client.query<{ name: string }>("SELECT name FROM schema_migrations")).rows.map((r) => r.name));

  const dir = join(stepDir, "db", "migrations");
  const files = readdirSync(dir).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort();
  const applied: string[] = [];
  for (const file of files) {
    if (done.has(file)) continue;
    const sql = readFileSync(join(dir, file), "utf8");
    try {
      await client.query("BEGIN");
      await client.query(sql);
      await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [file]);
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw new Error(`Migration ${file} failed and was rolled back: ${(err as Error).message}`);
    }
    log(`applied ${file}`);
    applied.push(file);
  }
  if (applied.length === 0) log("nothing to apply: the database is up to date");
  return applied;
}
