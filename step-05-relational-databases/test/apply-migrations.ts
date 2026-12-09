import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";

// Creates the auth tables in the test D1 database before any test runs.
// applyD1Migrations skips migrations that are already applied, so this is safe to repeat.
await applyD1Migrations(env.DB, (env as unknown as { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
