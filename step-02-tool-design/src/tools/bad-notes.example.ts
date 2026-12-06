// ⚠️ A DELIBERATELY BAD tool, kept only for the comparison in TOOL-DESIGN.md.
// It is never registered on the server: nothing imports registerBadNoteTool.
// Compare it with create_note in ./notes.ts.
import { env } from "cloudflare:workers";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

export function registerBadNoteTool(server: McpServer): void {
  server.registerTool(
    // Vague name: it doesn't say whether it creates, reads, updates or deletes.
    "notes",
    {
      // No description: the model has to guess what it does and when to use it.
      // Loose schema: any text in any field, no limits, nothing required, no enum.
      inputSchema: z.object({
        action: z.string().optional(),
        data: z.any().optional(),
        id: z.string().optional(),
      }),
      // No annotations: the client can't tell that one action deletes data.
    },
    async ({ action, data, id }) => {
      if (action === "add") {
        const newId = String(Date.now());
        await env.NOTES.put(`note:${newId}`, JSON.stringify(data));
        // Unstructured result: just text, no structured content.
        return { content: [{ type: "text", text: "ok" }] };
      }
      if (action === "del" && id) {
        await env.NOTES.delete(`note:${id}`);
        return { content: [{ type: "text", text: "ok" }] };
      }
      // Useless error: it doesn't say what went wrong or how to fix the call.
      return { isError: true, content: [{ type: "text", text: "error" }] };
    },
  );
}
