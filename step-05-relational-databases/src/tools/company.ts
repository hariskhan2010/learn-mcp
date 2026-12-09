import { env } from "cloudflare:workers";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { Identity } from "../tenant";

const Member = z.object({ name: z.string(), email: z.string(), role: z.string(), joinedAt: z.string() });

export function registerCompanyTools(server: McpServer, identity: Identity): void {
  server.registerTool(
    "list_company_members",
    {
      title: "List company members",
      description:
        "List the people in the user's company with their roles (admin or member). Only company admins may use this. Use it when an admin asks who is in their team or company.",
      inputSchema: z.object({}),
      outputSchema: z.object({ members: z.array(Member) }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      // The role check runs on every call, from the role looked up for this request.
      // Hiding a tool from a list would not be enough: anyone who knows its name can call it.
      if (identity.role !== "admin") {
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: "Forbidden (403): only company admins can list company members. Ask an admin of your company if you need this list.",
            },
          ],
        };
      }

      // The company comes from the verified identity, never from tool input.
      const { results } = await env.DB.prepare(
        `SELECT u."name" AS name, u."email" AS email, m."role" AS role, m."createdAt" AS joinedAt
         FROM "member" m JOIN "user" u ON u."id" = m."userId"
         WHERE m."organizationId" = ? ORDER BY m."createdAt" LIMIT 200`,
      )
        .bind(identity.orgId)
        .all<{ name: string; email: string; role: string; joinedAt: string | number }>();

      const members = results.map((r) => ({ ...r, joinedAt: new Date(r.joinedAt).toISOString() }));
      return {
        content: [{ type: "text", text: members.map((m) => `- ${m.name} <${m.email}> (${m.role})`).join("\n") }],
        structuredContent: { members },
      };
    },
  );
}
