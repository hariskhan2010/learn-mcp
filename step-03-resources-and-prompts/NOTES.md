Live MCP URL: https://learn-mcp-step-03.hariskhan2010.workers.dev/mcp

# Step 03: Resources and Prompts

## What I built
The step 2 notes server, copied and renamed to `learn-mcp-step-03`, with its own KV namespace (`learn-mcp-step-03-notes`, bound as `NOTES`), so step 2's notes are never touched. The same notes can now be reached in all three MCP ways:

- **Tools** (from step 2): `list_notes`, `get_note`, `create_note`, `delete_note`
- **Resources** (new): every note is a resource at `note://{id}` (`src/resources/notes.ts`). `resources/list` shows up to 100 notes, newest first, and `resources/read` returns the note's text with its title, category, customer and date.
- **Prompt** (new): `summarize_notes`, with an optional `tag` (a category or a customer name) (`src/prompts/notes.ts`).

KV namespace created with: `npx wrangler kv namespace create learn-mcp-step-03-notes`

## The three primitives and who controls each
| Primitive | Who picks it | In this server |
| --- | --- | --- |
| Tool | The **model** decides to call it | `list_notes`, `get_note`, `create_note`, `delete_note` |
| Resource | The **app or the user** attaches it, like a file | `note://{id}` |
| Prompt | The **user** picks it, often from a slash menu | `summarize_notes` |

## List-changed notification
When `create_note` or `delete_note` changes the notes, the server calls `handler.notify.resourcesChanged()` (wired in `src/index.ts` through `src/notify.ts`). The SDK declares `resources.listChanged: true` for us. A client opens a `subscriptions/listen` stream with `"notifications": { "resourcesListChanged": true }` to ask for it.

**What I found when I tested it:** the handler's change bus lives in one Worker's memory, so the message can only reach a listen stream on the **same Worker instance**, and Cloudflare runs many instances. Worse, in the Workers runtime one request can't write into a stream that belongs to another request. My test that opened a listen stream and then created a note in a second request failed with *"Cannot perform I/O on behalf of a different request"*. So on Cloudflare, with this stateless handler, the notification doesn't reach a listener. I removed that test and kept the call, because it is harmless when no one is listening.

That is fine for this step: the notification is only a hint to refresh, and the list always comes fresh from KV (`ttlMs: 0`), so a client that lists again sees the change. To deliver it for real, the listen stream and the change must meet in one place that outlives a single request: a Durable Object (step 11).

## Why MCP prompts are rarely used today, and how a skill differs
Prompts are still in the 2026-07-28 spec and are not deprecated, but few clients show them well and few servers ship them. A prompt only works if the **user** finds it in a menu and picks it at the start of a task, and each client shows prompts differently (or not at all). A **skill served over MCP** (step 10) is different:
- **Who picks it:** the **model** loads the skill when the task needs it; the user doesn't have to know it exists.
- **When it loads:** only its short description sits in context; the full instructions load when they are needed, so many skills cost little context.
- **Why it works better across clients:** a skill is served as a `skill://` resource and read with `resources/read`, which clients already support, instead of depending on each client's prompt menu.

## Tool, resource or prompt? (review of the whole server)
| Feature | Kind | Why |
| --- | --- | --- |
| `list_notes` | Tool | The model needs to find notes on its own while answering. |
| `get_note` | Tool | The model reads a note when the conversation needs it. Kept even though resources exist, because not every client shows resources. |
| `create_note` | Tool | It changes data, and only tools may have side effects. |
| `delete_note` | Tool | It changes data and can't be undone, so it is a tool with `destructiveHint: true`. |
| `note://{id}` | Resource | Fixed data at an address that the user chooses to attach, like a file. |
| `summarize_notes` | Prompt | A task the user starts on purpose. |

**Suggestions:** nothing needs to move now. In step 10, `summarize_notes` should become a skill, so the model can use it without the user picking it from a menu.

## Test results
13 tests pass, run in the Workers runtime through the real `/mcp` endpoint:
- `test/notes.test.ts` (6, from step 2) ✅
- `test/resources.test.ts` (4): a new note is listed as `note://{id}` and read back; the `note://{id}` template is listed; a missing note gives an error, not a crash; a deleted note leaves the list ✅
- `test/prompts.test.ts` (3): `summarize_notes` is listed with an optional `tag`; it tells the model to use `list_notes`; a tag narrows the summary ✅

The live server lists the `summarize_notes` prompt and the `note://{id}` template (checked with `prompts/list` and `resources/templates/list` after deploy).

## How the clients show resources and prompts
Checked in claude.ai on 9 Dec 2026 (connector "Step 03 Notes"):
- **Tools work** (`claude.png`): "Save a note: I called Ali at Karachi Foods, he wants a price list on Friday." → "Used Step 03 Notes: Save a new note" (`create_note`). At first Claude used my old step 2 connector, because both have the same tools; I removed the step 2 connector from Claude (the step 2 server stays live).
- **Resources are not shown:** in the **+** menu, under Plugins → Connectors, "Step 03 Notes" only has an on/off switch, with no list of `note://` resources to attach.
- **The prompt is not shown:** typing `/summ` in the chat box finds no `summarize_notes`.
- So claude.ai doesn't show MCP resources and prompts for custom connectors today. The server does serve them: the live `/mcp` URL answers `prompts/list` and `resources/templates/list` correctly, and the tests read a note resource and get the prompt over MCP. This is why the tools stay: they reach the same notes in every client.
- **ChatGPT works** (`chatgpt.png`, connector "Step 03 Notes", no authentication): "What notes do I have?" → ChatGPT listed my one note, "Call with Ali" (Karachi Foods, call), the same note I saved from Claude, because both clients use the same step 3 server and KV storage. ChatGPT reached it through the tools. I haven't checked yet whether ChatGPT can attach a resource or pick the prompt.

## How to run, test and deploy
Run these from inside `step-03-resources-and-prompts/`.

```bash
npm install          # install the packages
npm run dev          # run the server locally at http://localhost:8787/mcp
npm test             # run the tests in the Workers runtime
npm run typecheck    # generate Worker types, then type-check with TypeScript 7
npm run deploy       # deploy the Worker learn-mcp-step-03 to Cloudflare
```

## Known limits
- There is still no sign-in, so everyone who connects shares one set of notes. Step 4 adds sign-in and gives each user their own notes (and each resource read will check that the note belongs to the caller).
- The list-changed notification doesn't reach listeners on Cloudflare yet (see above); clients see changes when they list again.
- `resources/list` shows at most 100 notes.

## Practice questions
Practice: 1 C, 2 C, 3 B, 4 D (questions 5 to 10 still to do; not marked yet)

## Reflection
- **Learned:** I learned to make a prompt, a ready-made "summarize my notes" button. Each note got an address (`note://...`), called a resource. Claude doesn't show resources and prompts yet; only the tools work. ChatGPT showed the same note I saved in Claude.
- **Hard:** The hard part was that the MCP wasn't working, because Claude used my step 2 connector. We removed step 2 from Claude, and then it worked.
- **Next on my own:** How login works (step 4).
