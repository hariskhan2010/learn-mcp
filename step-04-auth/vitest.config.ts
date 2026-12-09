import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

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
        },
      },
    }),
  ],
  test: {
    setupFiles: ["./test/apply-migrations.ts"],
    // The first test also pays for starting the Workers runtime and loading the SDK,
    // which can take longer than Vitest's 5-second default on a slower machine.
    testTimeout: 30_000,
  },
});
