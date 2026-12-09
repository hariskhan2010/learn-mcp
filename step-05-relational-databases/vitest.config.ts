import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
import { connectionString } from "./scripts/db.ts";

// The same D1 migrations the deployed database gets, applied to the test database first.
const migrations = await readD1Migrations("./migrations");

// Run the tests inside the real Workers runtime, using this step's wrangler config.
export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        bindings: {
          TEST_MIGRATIONS: migrations,
          // Tests talk to http://localhost/mcp, so the issuer and the token audience match that.
          BETTER_AUTH_URL: "http://localhost",
          BETTER_AUTH_SECRET: "test-only-secret-at-least-32-characters-long",
          // The Worker under test talks to the TEST branch, never to the step's real branch.
          DATABASE_URL: connectionString("TEST_DATABASE_URL"),
        },
      },
    }),
  ],
  test: {
    // Wipes and re-migrates the test branch once, before any test file runs.
    globalSetup: ["./test/global-setup.ts"],
    setupFiles: ["./test/apply-migrations.ts"],
    // The first test also pays for starting the Workers runtime and loading the SDK, and the
    // database tests wait on the network, so allow more than Vitest's 5-second default.
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
});
