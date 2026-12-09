import { McpServer, type McpRequestContext } from "@modelcontextprotocol/server";
import type { Identity } from "./tenant";
import { registerCompanyTools } from "./tools/company";
import { registerSalesTools } from "./tools/sales";

// The factory: called once per request, so every request gets its own server
// and nothing from one caller can leak into another caller's answer.
// index.ts verifies the token and resolves the Identity before this runs, and passes it
// in authInfo.extra; without one, no tools are registered at all.
export function createServer(ctx?: McpRequestContext): McpServer {
  const server = new McpServer({ name: "learn-mcp-step-05", version: "1.0.0" });
  const identity = ctx?.authInfo?.extra?.identity as Identity | undefined;
  if (identity) {
    registerSalesTools(server, identity);
    registerCompanyTools(server, identity);
  }
  return server;
}
