import { env } from "cloudflare:workers";
import { ResourceTemplate, type McpServer } from "@modelcontextprotocol/server";
import { listNoteSummaries, readNote } from "../notes/store";
import { type Identity, notePrefix } from "../tenant";

// Resources are chosen by the app or the user (attached like a file), not by the model.
// The same notes stay reachable through the tools too, because not every client shows resources.

// How many notes resources/list shows. Enough for a demo, small enough for a client's menu.
const LIST_LIMIT = 100;

export function registerNoteResources(server: McpServer, identity: Identity): void {
  // A note:// URI is only an address, not a permission: every read looks under the caller's prefix,
  // so another user's note ID simply isn't found.
  const prefix = notePrefix(identity);

  server.registerResource(
    "note",
    // One template covers every note: note://<id>.
    new ResourceTemplate("note://{id}", {
      list: async () => {
        const page = await listNoteSummaries(env.NOTES, prefix, { limit: LIST_LIMIT });
        page.notes.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        return {
          resources: page.notes.map((n) => ({
            uri: `note://${n.id}`,
            name: n.title,
            description: `${n.category} note${n.customer ? ` about ${n.customer}` : ""}, saved ${n.createdAt.slice(0, 10)}`,
            mimeType: "text/plain",
          })),
        };
      },
    }),
    {
      title: "Account note",
      description: "One saved account note, as plain text. Attach it to give the conversation that note's full text.",
      mimeType: "text/plain",
    },
    async (uri, { id }) => {
      const noteId = Array.isArray(id) ? id[0] : id;
      const note = noteId ? await readNote(env.NOTES, prefix, noteId) : null;
      // A missing note is an error the client can show, not a crash.
      if (!note) throw new Error(`No note exists at ${uri.href}. List resources to see the notes that exist.`);
      const header = `${note.title}\nCategory: ${note.category}${note.customer ? `\nCustomer: ${note.customer}` : ""}\nSaved: ${note.createdAt}`;
      return { contents: [{ uri: uri.href, mimeType: "text/plain", text: `${header}\n\n${note.body}` }] };
    },
  );
}
