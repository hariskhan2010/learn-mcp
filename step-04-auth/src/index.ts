import { createMcpHandler } from "agents/mcp/server";
import { requireMcpAuth } from "@better-auth/mcp";
import { oauthProviderAuthServerMetadata, oauthProviderOpenIdConfigMetadata } from "@better-auth/oauth-provider";
import { auth, mcpResource } from "./auth/auth";
import { consentPage, signInPage } from "./auth/pages";
import { onNotesChanged } from "./notify";
import { createServer } from "./server";
import { resolveIdentity } from "./tenant";

// Built once when the Worker starts. This is safe because the handler holds no
// request data: for every request it calls createServer() to get a fresh McpServer.
const handler = createMcpHandler(createServer, { route: "/mcp" });

// When a note is created or deleted, tell clients listening on subscriptions/listen
// (on this same Worker instance) that the resource list changed.
onNotesChanged(() => handler.notify.resourcesChanged());

// /mcp is protected: requireMcpAuth checks the bearer token's signature, issuer, audience
// (it must be this server's /mcp URL) and expiry. With no valid token it answers 401 with a
// WWW-Authenticate header that points the client to our protected-resource metadata,
// which is how Claude and ChatGPT find out where to sign the user in.
const protectedMcp = requireMcpAuth(
  auth,
  async (request, claims) => {
    // Who is calling, and in which company: from the verified token, with the role
    // re-checked in D1 on this request.
    const identity = await resolveIdentity(claims);
    if (!identity) {
      return Response.json(
        { error: "forbidden", error_description: "You are not a member of the company this connection was made for. Reconnect the server." },
        { status: 403 },
      );
    }
    return handler.fetch(request, {
      authInfo: {
        token: request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") ?? "",
        clientId: typeof claims.azp === "string" ? claims.azp : "unknown",
        scopes: typeof claims.scope === "string" ? claims.scope.split(" ") : [],
        extra: { identity },
      },
    });
  },
  { resource: mcpResource() },
);

const authServerMetadata = oauthProviderAuthServerMetadata(auth);
const openIdMetadata = oauthProviderOpenIdConfigMetadata(auth);

export default {
  async fetch(request) {
    const { pathname } = new URL(request.url);

    if (pathname === "/mcp") return protectedMcp(request);

    // Discovery documents live at the site root, where MCP clients look for them.
    if (pathname.startsWith("/.well-known/oauth-authorization-server")) return authServerMetadata(request);
    if (pathname.startsWith("/.well-known/openid-configuration")) return openIdMetadata(request);
    // The mcp() plugin answers this one itself, at the site root, when the request reaches Better Auth.
    if (pathname.startsWith("/.well-known/oauth-protected-resource")) return auth.handler(request);

    // Better Auth's own API: sign-in, sign-up, the OAuth endpoints and /jwks.
    if (pathname.startsWith("/api/auth/")) return auth.handler(request);

    if (request.method === "GET" && pathname === "/sign-in") return signInPage();
    if (request.method === "GET" && pathname === "/consent") return consentPage();

    return new Response("Not found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
