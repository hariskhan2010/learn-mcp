import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

// Every request carries the protocol version and the client's capabilities in _meta
// (spec 2026-07-28: there is no initialize handshake any more).
const meta = {
  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientCapabilities": {},
  "io.modelcontextprotocol/clientInfo": { name: "vitest", version: "1.0.0" },
};

function callGreet(id: number, name: string): Promise<Response> {
  return exports.default.fetch(
    new Request("http://localhost/mcp", {
      method: "POST",
      headers: {
        // The handler refuses requests without a Host it trusts (DNS-rebinding protection).
        Host: "localhost",
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": "2026-07-28",
        "Mcp-Method": "tools/call",
        "Mcp-Name": "greet",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id,
        method: "tools/call",
        params: { name: "greet", arguments: { name }, _meta: meta },
      }),
    }),
  );
}

async function greetingFrom(response: Response): Promise<string> {
  const body = (await response.json()) as {
    result?: { structuredContent?: { greeting?: string } };
  };
  return body.result?.structuredContent?.greeting ?? "(no greeting)";
}

describe("greet", () => {
  it("gives each of 20 concurrent callers their own name back", async () => {
    const names = Array.from({ length: 20 }, (_, i) => `user-${i}`);

    // Start all 20 calls before awaiting any, so they really overlap.
    const responses = await Promise.all(names.map((name, i) => callGreet(i, name)));

    for (const [i, response] of responses.entries()) {
      expect(response.status).toBe(200);
      expect(await greetingFrom(response)).toBe(`Hello, ${names[i]}! Welcome to Stockroom.`);
    }
  });

  it("refuses an empty name with a clear error", async () => {
    const response = await callGreet(99, "");
    const body = (await response.json()) as { result?: { isError?: boolean } };
    expect(body.result?.isError).toBe(true);
  });
});
