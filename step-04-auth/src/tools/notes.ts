import { env } from "cloudflare:workers";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  Note,
  NoteCategory,
  NoteSummary,
  listNoteSummaries,
  readNote,
  removeNote,
  saveNote,
} from "../notes/store";
import { notesChanged } from "../notify";
import { type Identity, notePrefix } from "../tenant";

// Note IDs are UUIDs we generate, so anything else can't be a real note.
const NoteId = z.uuid().describe("The note's ID, exactly as returned by list_notes or create_note.");

// A recoverable error: it says what went wrong and what the model should do next.
function toolError(text: string) {
  return { isError: true, content: [{ type: "text" as const, text }] };
}

const notFound = (id: string) =>
  toolError(`No note has the ID "${id}". Call list_notes to see the IDs of the notes that exist.`);

export function registerNoteTools(server: McpServer, identity: Identity): void {
  // Every note this caller can touch lives under their own company and user prefix.
  const prefix = notePrefix(identity);

  server.registerTool(
    "list_notes",
    {
      title: "List notes",
      description:
        "List your own saved account notes, newest first, showing each note's ID, title, category and customer but not its full text. Use this when the user asks what notes exist, or to find a note's ID before calling get_note or delete_note.",
      inputSchema: z.object({
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .default(20)
          .describe("How many notes to return, from 1 to 50. Defaults to 20."),
        cursor: z
          .string()
          .max(1000)
          .optional()
          .describe("Leave this out for the first page. To get the next page, pass nextCursor from the previous result."),
      }),
      outputSchema: z.object({
        notes: z.array(NoteSummary),
        nextCursor: z.string().optional(),
      }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ limit, cursor }) => {
      const page = await listNoteSummaries(env.NOTES, prefix, { limit, cursor });
      // KV lists keys alphabetically, so sort the page by date for a useful order.
      page.notes.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const text =
        page.notes.length === 0
          ? "There are no notes yet. Use create_note to save one."
          : page.notes.map((n) => `- ${n.title} (${n.category}${n.customer ? `, ${n.customer}` : ""}) [id: ${n.id}]`).join("\n");
      return {
        content: [{ type: "text", text: page.nextCursor ? `${text}\nMore notes exist: pass nextCursor to see them.` : text }],
        structuredContent: page,
      };
    },
  );

  server.registerTool(
    "get_note",
    {
      title: "Read a note",
      description:
        "Read one saved note in full, including its text. Use this when the user wants to see or check what a specific note says. If you don't know the note's ID, call list_notes first.",
      inputSchema: z.object({ id: NoteId }),
      outputSchema: z.object({ note: Note }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ id }) => {
      const note = await readNote(env.NOTES, prefix, id);
      if (!note) return notFound(id);
      return {
        content: [{ type: "text", text: `${note.title} (${note.category})\n\n${note.body}` }],
        structuredContent: { note },
      };
    },
  );

  server.registerTool(
    "create_note",
    {
      title: "Save a new note",
      description:
        "Save a new account note, for example about a call or meeting with a customer. Use this when the user asks you to note, write down, remember or save something. It always creates a new note; it never changes an existing one.",
      inputSchema: z.object({
        title: z.string().trim().min(1).max(100).describe("A short title, for example \"Call with Ali\". At most 100 characters."),
        body: z.string().trim().min(1).max(2000).describe("The full text of the note. At most 2,000 characters."),
        category: NoteCategory.default("general").describe(
          "What kind of note this is: call, meeting, follow_up or general. Defaults to general.",
        ),
        customer: z
          .string()
          .trim()
          .min(1)
          .max(100)
          .optional()
          .describe("The customer company the note is about, for example \"Karachi Foods\", if there is one."),
      }),
      outputSchema: z.object({ note: Note }),
      // It adds data but never overwrites or deletes anything, so it isn't destructive.
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ title, body, category, customer }) => {
      const note: Note = {
        id: crypto.randomUUID(),
        title,
        body,
        category,
        customer,
        createdAt: new Date().toISOString(),
      };
      await saveNote(env.NOTES, prefix, note);
      notesChanged();
      return {
        content: [{ type: "text", text: `Saved the note "${note.title}" with ID ${note.id}.` }],
        structuredContent: { note },
      };
    },
  );

  server.registerTool(
    "delete_note",
    {
      title: "Delete a note",
      description:
        "Permanently delete one saved note. Use this only when the user clearly asks to delete or remove a specific note. If you don't know the note's ID, call list_notes first, and check with the user that you have the right note.",
      inputSchema: z.object({ id: NoteId }),
      outputSchema: z.object({ deletedId: z.string() }),
      // Deleting can't be undone, so the client should confirm with the user first.
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ id }) => {
      const removed = await removeNote(env.NOTES, prefix, id);
      if (!removed) return notFound(id);
      notesChanged();
      return {
        content: [{ type: "text", text: `Deleted the note with ID ${id}.` }],
        structuredContent: { deletedId: id },
      };
    },
  );
}
