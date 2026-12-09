import { createMcpHandler } from "agents/mcp/server";
import { onNotesChanged } from "./notify";
import { createServer } from "./server";

// Built once when the Worker starts. This is safe because the handler holds no
// request data: for every request it calls createServer() to get a fresh McpServer.
const handler = createMcpHandler(createServer, { route: "/mcp" });

// When a note is created or deleted, tell clients listening on subscriptions/listen
// (on this same Worker instance) that the resource list changed.
onNotesChanged(() => handler.notify.resourcesChanged());

// Export an object with fetch, not the handler itself: Wrangler would treat a
// bare callable default export as an entrypoint class.
export default {
  fetch(request, env, ctx) {
    return handler(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
