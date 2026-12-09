// Used ONLY by Better Auth's CLI (npx auth generate) to write the D1 migration.
// The real config is src/auth/auth.ts, which needs the Workers runtime (cloudflare:workers),
// so the CLI can't load it. The tables depend only on which plugins are on, so this file
// lists the same plugins against a throwaway in-memory SQLite database.
// If you add or remove a plugin in src/auth/auth.ts, change it here too and regenerate.
import { DatabaseSync } from "node:sqlite";
import { betterAuth } from "better-auth";
import { jwt, organization } from "better-auth/plugins";
import { mcp } from "@better-auth/mcp";
import { cimd } from "@better-auth/cimd";

export const auth = betterAuth({
  database: new DatabaseSync(":memory:"),
  baseURL: "https://example.invalid",
  secret: "schema-generation-only-not-a-real-secret",
  emailAndPassword: { enabled: true },
  plugins: [
    organization({ creatorRole: "admin" }),
    jwt({ disableSettingJwtHeader: true }),
    mcp({ resource: "https://example.invalid/mcp", loginPage: "/sign-in", consentPage: "/consent" }),
    cimd({ fetchClientMetadataResource: fetch, metadataProfile: "mcp-2026-07-28" }),
  ],
});
