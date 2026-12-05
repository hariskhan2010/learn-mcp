import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

const GetTimeInput = z.object({
  timezone: z
    .string()
    .min(1)
    .max(64)
    .optional()
    .describe('An IANA time zone such as "Asia/Karachi" or "Europe/London". Leave it out for UTC.'),
});

const GetTimeOutput = z.object({
  timezone: z.string(),
  localTime: z.string(),
  utc: z.string(),
});

// Intl throws a RangeError for a zone it doesn't know, which is how we validate the name.
function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone });
    return true;
  } catch {
    return false;
  }
}

export function registerGetTime(server: McpServer): void {
  server.registerTool(
    "get_time",
    {
      title: "Get the current time",
      description:
        "Get the current date and time, optionally in a given IANA time zone. Use this when the user asks what time or date it is, here or in another city.",
      inputSchema: GetTimeInput,
      outputSchema: GetTimeOutput,
      // The answer changes every second, so it isn't idempotent, but it only reads.
      annotations: { readOnlyHint: true, idempotentHint: false, openWorldHint: false },
    },
    async ({ timezone }) => {
      const timeZone = timezone ?? "UTC";
      if (!isValidTimeZone(timeZone)) {
        // A recoverable error: it tells the model exactly how to fix the call.
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `"${timeZone}" is not a known IANA time zone. Try a name like "Asia/Karachi" or "America/New_York", or leave timezone out for UTC.`,
            },
          ],
        };
      }

      const now = new Date();
      const localTime = new Intl.DateTimeFormat("en-GB", {
        timeZone,
        dateStyle: "full",
        timeStyle: "long",
      }).format(now);
      const result = { timezone: timeZone, localTime, utc: now.toISOString() };
      return {
        content: [{ type: "text", text: `It is ${localTime} (${timeZone}).` }],
        structuredContent: result,
      };
    },
  );
}
