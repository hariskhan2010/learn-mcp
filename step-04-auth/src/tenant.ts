import { env } from "cloudflare:workers";

// Who is calling, resolved once per request from the verified access token.
// Tools receive this object; no tool, resource or prompt ever takes a user or company ID as input.
export type Identity = {
  userId: string;
  orgId: string;
  role: "admin" | "member";
};

/**
 * Turns verified token claims into an Identity.
 * - The user is the token's subject (`sub`).
 * - The company is the `org` claim, chosen when the user connected.
 * - The role is looked up in D1 on EVERY request, so removing or demoting someone
 *   takes effect on their next call, not when their token expires.
 * Returns null when the user is no longer a member of that company.
 */
export async function resolveIdentity(claims: Record<string, unknown>): Promise<Identity | null> {
  const userId = typeof claims.sub === "string" ? claims.sub : undefined;
  const orgId = typeof claims.org === "string" ? claims.org : undefined;
  if (!userId || !orgId) return null;

  const row = await env.DB.prepare(`SELECT "role" FROM "member" WHERE "userId" = ? AND "organizationId" = ? LIMIT 1`)
    .bind(userId, orgId)
    .first<{ role: string }>();
  if (!row) return null;

  // Better Auth can store several roles as "admin,member"; anything with admin counts as admin.
  const role = row.role.split(",").map((r) => r.trim()).includes("admin") ? "admin" : "member";
  return { userId, orgId, role };
}

/** The KV key prefix for one user's notes: org:<orgId>:user:<userId>:note: */
export function notePrefix(identity: Identity): string {
  return `org:${identity.orgId}:user:${identity.userId}:note:`;
}
