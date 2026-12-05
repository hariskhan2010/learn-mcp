Live MCP URL: https://learn-mcp-step-01.hariskhan2010.workers.dev/mcp

# Step 01: Hello World: Notes

## What I built
A minimal remote MCP server in TypeScript with two read-only tools, `greet` and `get_time`, deployed to Cloudflare Workers as `learn-mcp-step-01` and served over Streamable HTTP at `/mcp`. The handler (`createMcpHandler`) is created once, and its factory builds a fresh `McpServer` for every request, so no request data is shared between callers. Claude and ChatGPT both connect to it as a custom MCP server with no sign-in.

## Tools
| Tool | What it does | Annotations |
| --- | --- | --- |
| `greet` | Greets a person by name (`name`: required, 1 to 100 characters) | `readOnlyHint: true`, `idempotentHint: true` |
| `get_time` | Tells the current time, optionally in an IANA time zone such as `Asia/Karachi`; an unknown zone returns a clear, fixable error | `readOnlyHint: true` |

## Test results
- **20 concurrent `greet` calls** (`test/greet.test.ts`): each caller got their own name back. ✅
- **Planted bug:** I stored the name in one shared module-level variable. The test failed: `user-0` got `Hello, user-19! Welcome to Stockroom.` Then I removed the bug and the test passed again. This proves the test catches shared state between requests. ✅
- **Bad input:** an empty name is refused with a validation error. ✅
- **Claude** (`claude.png`) and **ChatGPT** (`chatgpt.png`) both called `greet` on the live server. ChatGPT didn't ask for confirmation, because `greet` is marked `readOnlyHint: true`. ✅

## How to run, test and deploy
Run these from inside `step-01-hello-world/`.

```bash
npm install          # install the packages
npm run dev          # run the server locally at http://localhost:8787/mcp
npm test             # run the tests in the Workers runtime
npm run typecheck    # generate Worker types, then type-check with TypeScript 7
npm run deploy       # deploy the Worker learn-mcp-step-01 to Cloudflare
```

## Reflection
- **Learned:** I learned how to build an MCP server and connect it to AI platforms like Claude and ChatGPT.
- **Hard:** The hard part was the Cloudflare subdomain. I got past it by choosing a name (hariskhan2010) so my server could get its web address.
- **Next on my own:** I will make my own guide about building and deploying an MCP server, and read it again.
