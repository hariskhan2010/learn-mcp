# Tool design: a bad tool vs a good one

The bad tool is in `src/tools/bad-notes.example.ts` and is never registered on the server. The good tools are in `src/tools/notes.ts`. The model chooses and calls a tool using only what it can read: the name, the description, the input schema and the annotations. Everything below is about those.

| | ❌ Bad: `notes` | ✅ Good: `create_note` (and its siblings) |
| --- | --- | --- |
| **Name** | `notes`: a noun that could mean list, read, add or delete | Verb + noun: `create_note`, `list_notes`, `get_note`, `delete_note`. Each name says what it does |
| **Description** | None | Says what it does **and when to use it** ("Use this when the user asks you to note, write down, remember or save something"), and what it never does ("it never changes an existing one") |
| **Input schema** | Everything optional; `action` is free text (`"add"`? `"create"`? `"new"`?); `data` is `any`; no length limits | Required fields; `title` 1–100 characters, `body` 1–2,000; `category` is an enum (`call`, `meeting`, `follow_up`, `general`) with a default; IDs must be UUIDs; each field has its own description |
| **Granularity** | One tool does several jobs, chosen by a hidden `action` string | One tool per job, so choosing the tool *is* choosing the job |
| **Annotations** | None, so the client can't tell that `del` destroys data | `readOnlyHint` on the read tools; `destructiveHint: true` on `delete_note`, so the client can ask the user before deleting |
| **Result** | The text `"ok"` | A short text summary **plus** structured content (the saved note, with its ID) that the model can use in the next call |
| **Errors** | `"error"` | Recoverable: `No note has the ID "…". Call list_notes to see the IDs of the notes that exist.` |

## Why the good version gets called correctly more often

1. **The model picks tools by reading them.** With no description and a vague name, `notes` competes with every other tool on the user's connectors, and the model has to guess. `create_note` matches the user's words ("save a note") directly.
2. **The schema is the instructions for the arguments.** With `action: string`, the model has to invent the magic word `"add"`, and `"create"` silently fails. An enum and required fields leave nothing to guess, and bad input is refused **before** the tool runs.
3. **A useful error lets the model fix itself.** `"error"` leaves it stuck; "call list_notes to see the IDs" tells it the next step.
4. **Annotations protect the user.** Without `destructiveHint`, a delete looks as harmless as a read, so the client has no reason to ask for confirmation.
5. **Structured results chain.** `create_note` returns the new note's ID, so the model can `get_note` or `delete_note` it next without asking the user.
