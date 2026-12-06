import { McpServer } from "@modelcontextprotocol/server";
import { registerNoteTools } from "./tools/notes";

// The factory: called once per request, so every request gets its own server
// and nothing from one caller can leak into another caller's answer.
export function createServer(): McpServer {
  const server = new McpServer({ name: "learn-mcp-step-02", version: "1.0.0" });
  registerNoteTools(server);
  return server;
}
