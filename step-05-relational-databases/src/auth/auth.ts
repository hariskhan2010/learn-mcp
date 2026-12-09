import { env } from "cloudflare:workers";
import { betterAuth } from "better-auth";
import { jwt, organization } from "better-auth/plugins";
import { mcp } from "@better-auth/mcp";
import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataDocument } from "./cimd-fetch";

// The MCP endpoint is the protected resource. Every access token is issued for exactly
// this URL (its audience), so a token made for another server is refused here.
export const mcpResource = () => `${env.BETTER_AUTH_URL}/mcp`;

/** Finds the first company a user belongs to, straight from the member table in D1. */
async function firstCompanyOf(userId: string): Promise<string | undefined> {
  const row = await env.DB.prepare(`SELECT "organizationId" FROM "member" WHERE "userId" = ? ORDER BY "createdAt" LIMIT 1`)
    .bind(userId)
    .first<{ organizationId: string }>();
  return row?.organizationId;
}

export const auth = betterAuth({
  // Better Auth reads D1 directly: no ORM or adapter package needed.
  database: env.DB,
  baseURL: env.BETTER_AUTH_URL,
  secret: env.BETTER_AUTH_SECRET,
  // People sign in with an email and a password on our own /sign-in page.
  emailAndPassword: { enabled: true },
  // The jwt() plugin's own /token route isn't needed: MCP clients get tokens from /oauth2/token.
  disabledPaths: ["/token"],

  databaseHooks: {
    user: {
      create: {
        // Every user belongs to a company. A first sign-up gets a personal company, as its admin.
        after: async (user) => {
          await auth.api.createOrganization({
            body: { name: `${user.name || user.email}'s company`, slug: `org-${user.id}`.toLowerCase(), userId: user.id },
          });
        },
      },
    },
    session: {
      create: {
        // A new session starts in the user's company, so the token can carry it.
        before: async (session) => {
          const organizationId = await firstCompanyOf(session.userId);
          return { data: { ...session, activeOrganizationId: organizationId ?? null } };
        },
      },
    },
  },

  plugins: [
    // Companies (tenants), members and roles. The person who creates a company is its admin.
    organization({ creatorRole: "admin" }),
    // Signs access tokens and publishes the public keys (/jwks) that verify them.
    jwt({ disableSettingJwtHeader: true }),
    // The OAuth server that Claude and ChatGPT sign users in through.
    mcp({
      resource: mcpResource(),
      loginPage: "/sign-in",
      consentPage: "/consent",
      // Client ID Metadata Documents (cimd below) are the preferred way for an app to say who it is.
      // Dynamic Client Registration stays on only as the fallback the 2026-07-28 spec still allows.
      allowDynamicClientRegistration: true,
      allowUnauthenticatedClientRegistration: true,
      // The company the user is in when they connect is stored with their consent...
      postLogin: {
        page: "/sign-in",
        // At sign-up the company is created just after the session, so the session may not have it yet:
        // fall back to the user's company in the member table.
        consentReferenceId: async ({ session, user }) =>
          (session.activeOrganizationId as string | undefined) ?? (await firstCompanyOf(user.id)),
        shouldRedirect: async () => false,
      },
      // ...and written into every access token as the "org" claim. The server reads the
      // company only from this verified claim, never from anything a tool call sends.
      // (A token refreshed from an older grant with no stored company falls back to the user's company.)
      customAccessTokenClaims: async ({ referenceId, user }) => {
        const org = referenceId ?? (user ? await firstCompanyOf(user.id) : undefined);
        return org ? { org } : {};
      },
    }),
    cimd({ fetchClientMetadataResource: fetchClientMetadataDocument, metadataProfile: "mcp-2026-07-28" }),
  ],
});
