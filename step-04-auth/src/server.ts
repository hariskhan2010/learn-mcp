import { McpServer, type McpRequestContext } from "@modelcontextprotocol/server";
import { registerNotePrompts } from "./prompts/notes";
import { registerNoteResources } from "./resources/notes";
import type { Identity } from "./tenant";
import { registerCompanyTools } from "./tools/company";
import { registerNoteTools } from "./tools/notes";

// The factory: called once per request, so every request gets its own server
// and nothing from one caller can leak into another caller's answer.
// index.ts verifies the token and resolves the Identity before this runs, and passes it
// in authInfo.extra; without one, no tools are registered at all.
export function createServer(ctx?: McpRequestContext): McpServer {
  const server = new McpServer({ name: "learn-mcp-step-04", version: "1.0.0" });
  const identity = ctx?.authInfo?.extra?.identity as Identity | undefined;
  if (identity) {
    registerNoteTools(server, identity);
    registerNoteResources(server, identity);
    registerCompanyTools(server, identity);
  }
  registerNotePrompts(server);
  return server;
}
