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

// Every key starts with the company and the owner: org:<orgId>:user:<userId>:note:<id>.
// The prefix is built only from the verified identity (see tenant.ts), so a user can't
// reach another user's notes, even if they guess a note ID.
const keyFor = (prefix: string, id: string) => `${prefix}${id}`;

export async function saveNote(kv: KVNamespace, prefix: string, note: Note): Promise<void> {
  const summary: NoteSummary = {
    id: note.id,
    title: note.title,
    category: note.category,
    customer: note.customer,
    createdAt: note.createdAt,
  };
  // The summary goes in KV metadata, so list_notes can show every note without reading each one.
  await kv.put(keyFor(prefix, note.id), JSON.stringify(note), { metadata: summary });
}

export async function readNote(kv: KVNamespace, prefix: string, id: string): Promise<Note | null> {
  const raw = await kv.get(keyFor(prefix, id));
  if (raw === null) return null;
  // Validate what comes back out of storage too, instead of trusting its shape.
  const parsed = Note.safeParse(JSON.parse(raw));
  return parsed.success ? parsed.data : null;
}

export async function removeNote(kv: KVNamespace, prefix: string, id: string): Promise<boolean> {
  if ((await kv.get(keyFor(prefix, id))) === null) return false;
  await kv.delete(keyFor(prefix, id));
  return true;
}

export async function listNoteSummaries(
  kv: KVNamespace,
  prefix: string,
  options: { limit: number; cursor?: string },
): Promise<{ notes: NoteSummary[]; nextCursor?: string }> {
  const page = await kv.list<NoteSummary>({
    prefix,
    limit: options.limit,
    cursor: options.cursor,
  });
  const notes = page.keys
    .map((key) => NoteSummary.safeParse(key.metadata))
    .filter((result) => result.success)
    .map((result) => result.data);
  return { notes, nextCursor: page.list_complete ? undefined : page.cursor };
}
