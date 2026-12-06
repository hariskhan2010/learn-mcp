import { z } from "zod";

// The kinds of note a sales rep writes. An enum keeps the model from inventing new kinds.
export const NoteCategory = z.enum(["call", "meeting", "follow_up", "general"]);

export const Note = z.object({
  id: z.string(),
  title: z.string(),
  body: z.string(),
  category: NoteCategory,
  customer: z.string().optional(),
  createdAt: z.string(),
});
export type Note = z.infer<typeof Note>;

// A short version of a note for lists, so list results stay small in the model's context.
export const NoteSummary = Note.omit({ body: true });
export type NoteSummary = z.infer<typeof NoteSummary>;

// Every key starts with "note:" so a list only ever sees notes. From step 4 the key
// also starts with the company and user, so each person sees only their own notes.
const PREFIX = "note:";
const keyFor = (id: string) => `${PREFIX}${id}`;

export async function saveNote(kv: KVNamespace, note: Note): Promise<void> {
  const summary: NoteSummary = {
    id: note.id,
    title: note.title,
    category: note.category,
    customer: note.customer,
    createdAt: note.createdAt,
  };
  // The summary goes in KV metadata, so list_notes can show every note without reading each one.
  await kv.put(keyFor(note.id), JSON.stringify(note), { metadata: summary });
}

export async function readNote(kv: KVNamespace, id: string): Promise<Note | null> {
  const raw = await kv.get(keyFor(id));
  if (raw === null) return null;
  // Validate what comes back out of storage too, instead of trusting its shape.
  const parsed = Note.safeParse(JSON.parse(raw));
  return parsed.success ? parsed.data : null;
}

export async function removeNote(kv: KVNamespace, id: string): Promise<boolean> {
  if ((await kv.get(keyFor(id))) === null) return false;
  await kv.delete(keyFor(id));
  return true;
}

export async function listNoteSummaries(
  kv: KVNamespace,
  options: { limit: number; cursor?: string },
): Promise<{ notes: NoteSummary[]; nextCursor?: string }> {
  const page = await kv.list<NoteSummary>({
    prefix: PREFIX,
    limit: options.limit,
    cursor: options.cursor,
  });
  const notes = page.keys
    .map((key) => NoteSummary.safeParse(key.metadata))
    .filter((result) => result.success)
    .map((result) => result.data);
  return { notes, nextCursor: page.list_complete ? undefined : page.cursor };
}
