import { env, exports } from "cloudflare:workers";
import { auth, mcpResource } from "../src/auth/auth";

// Every request carries the protocol version and the client's capabilities in _meta
// (spec 2026-07-28: there is no initialize handshake any more).
const meta = {
  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientCapabilities": {},
  "io.modelcontextprotocol/clientInfo": { name: "vitest", version: "1.0.0" },
};

let nextId = 1;

export type ToolResult = {
  isError?: boolean;
  content: { type: string; text: string }[];
  structuredContent?: Record<string, unknown>;
};

/** A signed-up test user, with the company their sign-up created and an access token for /mcp. */
export type TestUser = { userId: string; orgId: string; token: string };

/**
 * Signs a real user up through Better Auth (which also creates their personal company),
 * then signs an access token the way the OAuth server does: for this server's /mcp
 * audience, with the user as subject and their company in the "org" claim.
 */
export async function createUser(label = "user"): Promise<TestUser> {
  const email = `${label}-${crypto.randomUUID()}@test.local`;
  const { user } = await auth.api.signUpEmail({ body: { email, password: "correct-horse-battery", name: label } });
  const row = await env.DB.prepare(`SELECT "organizationId" FROM "member" WHERE "userId" = ?`)
    .bind(user.id)
    .first<{ organizationId: string }>();
  if (!row) throw new Error("Sign-up did not create a company for the user.");
  const token = await signToken({ sub: user.id, org: row.organizationId });
  return { userId: user.id, orgId: row.organizationId, token };
}

/** Signs an access token for /mcp with the given claims (tests use it to forge odd tokens too). */
export async function signToken(claims: Record<string, unknown>): Promise<string> {
  // The OAuth server sets the issuer to Better Auth's base URL; requireMcpAuth checks it.
  const { baseURL } = await auth.$context;
  const now = Math.floor(Date.now() / 1000);
  const { token } = await auth.api.signJWT({
    body: {
      payload: { iss: baseURL, aud: mcpResource(), azp: "vitest-client", scope: "openid", iat: now, exp: now + 600, ...claims },
    },
  });
  return token;
}

/** Adds an existing user to another company with a role, as an admin inviting them would. */
export async function addMember(userId: string, orgId: string, role: "admin" | "member"): Promise<void> {
  await env.DB.prepare(`INSERT INTO "member" ("id", "organizationId", "userId", "role", "createdAt") VALUES (?, ?, ?, ?, ?)`)
    .bind(crypto.randomUUID(), orgId, userId, role, Date.now())
    .run();
}

// Most tests don't care who is calling, so they share one default signed-in user.
let defaultUser: Promise<TestUser> | undefined;
export const getDefaultUser = () => (defaultUser ??= createUser("default"));

/** Sends a raw POST to /mcp, with or without a token, and returns the HTTP response. */
export async function postMcp(method: string, params: Record<string, unknown>, token?: string, name?: string): Promise<Response> {
  const headers: Record<string, string> = {
    // The handler refuses requests without a Host it trusts (DNS-rebinding protection).
    Host: "localhost",
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    "MCP-Protocol-Version": "2026-07-28",
    "Mcp-Method": method,
  };
  if (name) headers["Mcp-Name"] = name;
  if (token) headers.Authorization = `Bearer ${token}`;
  return exports.default.fetch(
    new Request("http://localhost/mcp", {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method, params: { ...params, _meta: meta } }),
    }),
  );
}

/**
 * Sends any MCP request (resources/list, resources/read, prompts/get...) through the real
 * /mcp endpoint as a signed-in user. `name` goes in the Mcp-Name header: the resource URI or the prompt name.
 */
export async function callMcp<T>(method: string, params: Record<string, unknown> = {}, name?: string, user?: TestUser): Promise<T> {
  const caller = user ?? (await getDefaultUser());
  const response = await postMcp(method, params, caller.token, name);
  const body = (await response.json()) as { result?: T; error?: { message: string } };
  if (!body.result) throw new Error(`MCP error from ${method}: ${body.error?.message ?? JSON.stringify(body)}`);
  return body.result;
}

/** Calls one tool through the real /mcp endpoint as a signed-in user, exactly as Claude or ChatGPT would. */
export async function callTool(name: string, args: Record<string, unknown>, user?: TestUser): Promise<ToolResult> {
  const caller = user ?? (await getDefaultUser());
  const response = await postMcp("tools/call", { name, arguments: args }, caller.token, name);
  const body = (await response.json()) as { result?: ToolResult; error?: unknown };
  if (!body.result) throw new Error(`No result from ${name}: ${JSON.stringify(body.error ?? body)}`);
  return body.result;
}
