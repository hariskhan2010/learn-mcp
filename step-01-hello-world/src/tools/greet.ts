import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

// One schema gives the TypeScript type, the runtime check and the JSON Schema the model sees.
const GreetInput = z.object({
  name: z
    .string()
    .min(1)
    .max(100)
    .describe("The name of the person to greet, for example \"Haris\"."),
});

const GreetOutput = z.object({
  greeting: z.string(),
});

export function registerGreet(server: McpServer): void {
  server.registerTool(
    "greet",
    {
      title: "Greet someone",
      description:
        "Greet a person by name with a friendly welcome message. Use this when the user asks you to say hello to, greet or welcome someone.",
      inputSchema: GreetInput,
      outputSchema: GreetOutput,
      // Reads nothing and changes nothing, so the client can call it without a confirmation.
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ name }) => {
      const greeting = `Hello, ${name}! Welcome to Stockroom.`;
      return {
        content: [{ type: "text", text: greeting }],
        structuredContent: { greeting },
      };
    },
  );
}
