import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// Run the tests inside the real Workers runtime, using this step's wrangler config.
export default defineConfig({
  plugins: [cloudflareTest({ wrangler: { configPath: "./wrangler.jsonc" } })],
  test: {
    // The first test also pays for starting the Workers runtime and loading the SDK,
    // which can take longer than Vitest's 5-second default on a slower machine.
    testTimeout: 30_000,
  },
});
