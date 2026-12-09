import { exports } from "cloudflare:workers";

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

/**
 * Sends any MCP request (resources/list, resources/read, prompts/get...) through the real
 * /mcp endpoint. `name` goes in the Mcp-Name header: the resource URI or the prompt name.
 */
export async function callMcp<T>(method: string, params: Record<string, unknown> = {}, name?: string): Promise<T> {
  const headers: Record<string, string> = {
    Host: "localhost",
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    "MCP-Protocol-Version": "2026-07-28",
    "Mcp-Method": method,
  };
  if (name) headers["Mcp-Name"] = name;
  const response = await exports.default.fetch(
    new Request("http://localhost/mcp", {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method, params: { ...params, _meta: meta } }),
    }),
  );
  const body = (await response.json()) as { result?: T; error?: { message: string } };
  if (!body.result) throw new Error(`MCP error from ${method}: ${body.error?.message ?? JSON.stringify(body)}`);
  return body.result;
}

/** Calls one tool through the real /mcp endpoint, exactly as Claude or ChatGPT would. */
export async function callTool(name: string, args: Record<string, unknown>): Promise<ToolResult> {
  const response = await exports.default.fetch(
    new Request("http://localhost/mcp", {
      method: "POST",
      headers: {
        // The handler refuses requests without a Host it trusts (DNS-rebinding protection).
        Host: "localhost",
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": "2026-07-28",
        "Mcp-Method": "tools/call",
        "Mcp-Name": name,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: nextId++,
        method: "tools/call",
        params: { name, arguments: args, _meta: meta },
      }),
    }),
  );
  const body = (await response.json()) as { result?: ToolResult; error?: unknown };
  if (!body.result) throw new Error(`No result from ${name}: ${JSON.stringify(body.error)}`);
  return body.result;
}
