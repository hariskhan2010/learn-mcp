Live MCP URL: https://learn-mcp-step-04.hariskhan2010.workers.dev/mcp

Defence video: TODO (link)

# Step 04: Authorization with Better Auth and D1

## What I built
The step 3 notes server, copied and renamed to `learn-mcp-step-04`, now behind OAuth sign-in. It has its own KV namespace (`learn-mcp-step-04-notes`) and its own D1 database for auth data only (`learn-mcp-step-04-auth`).

- **Better Auth** (`src/auth/auth.ts`) runs inside the Worker and is the OAuth server. It stores users, sessions, companies, members and OAuth clients/tokens in **D1** (`database: env.DB`, no adapter needed).
- Plugins: `organization()` (companies and roles; the creator of a company is its `admin`), `jwt()` (signs access tokens and publishes `/api/auth/jwks`), `mcp()` from `@better-auth/mcp` (the OAuth server: `/api/auth/oauth2/authorize`, `/oauth2/token`, `/oauth2/register`, and the protected-resource metadata), and `cimd()` from `@better-auth/cimd` (Client ID Metadata Documents). No `oauthProvider()`, because `mcp()` already is one.
- **Sign-in and consent pages** (`src/auth/pages.ts`): `/sign-in` (sign in or create an account with email and password) and `/consent` ("Allow access?"). Plain HTML; nothing from the URL is written into the HTML on the server, and a strict Content-Security-Policy is set.
- **Every user belongs to a company.** Sign-up creates a personal company with the user as `admin` (a `databaseHooks.user.create.after` hook).
- **The company goes into the token.** When the user connects, their company is stored with their consent (`postLogin.consentReferenceId`) and written into every access token as an `org` claim (`customAccessTokenClaims`).
- **`/mcp` is protected** with `requireMcpAuth` (`src/index.ts`): it checks the token's signature, issuer, audience (it must be this server's `/mcp`), expiry and `azp`. No token → **401** with `WWW-Authenticate: Bearer resource_metadata="…/.well-known/oauth-protected-resource/mcp"`.
- **Tenant module** (`src/tenant.ts`): turns the verified claims into `{ userId, orgId, role }`. The user is `sub`, the company is the `org` claim, and the **role is looked up in D1 on every request**, so removing or demoting someone works on their next call. A user who isn't a member of the token's company gets **403**. No tool, resource or prompt takes a user or company ID as input.
- **Per-user notes:** every KV key is `org:<orgId>:user:<userId>:note:<noteId>`, built only from the verified identity. I checked the live KV after saving a note from Claude: the key had exactly this shape.
- **Admin-only tool:** `list_company_members` checks the role on every call and returns a 403-style error for members.

### Which client registration Claude and ChatGPT used
Both used **Client ID Metadata Documents**, the way the 2026-07-28 spec prefers. In D1's `oauthClient` table their client IDs are URLs: `https://claude.ai/oauth/mcp-oauth-client-metadata` and `https://chatgpt.com/oauth/client.json`. Dynamic Client Registration stays on only as the fallback the spec still allows.

### The CIMD fetcher (`src/auth/cimd-fetch.ts`)
Better Auth's ready-made fetcher is Node-only, so the Worker has its own: HTTPS only, no IP addresses or local host names, redirects (301, 302, 303, 307, 308) refused, and 304 Not Modified let through for revalidation.

## Problems I hit and how they were fixed
1. **`ZodLazy is not a constructor` on deploy.** Better Auth imports `zod/v4` and the rest of the code imports `zod`, so the bundle had two Zod copies. Fixed with `"alias": { "zod/v4": "zod" }` in `wrangler.jsonc` (the fix the step README suggests).
2. **Claude: "You signed in, but it then refused Claude's request."** At sign-up the company is created just after the session, so the session had no company, the token had no `org` claim, and `/mcp` answered 403. I found it by checking D1 (`session.activeOrganizationId` was empty, `oauthConsent.referenceId` was null). Fix: when a token is made, fall back to the user's company from the `member` table.
3. **The protected-resource metadata returned 404.** I had rewritten its path to `/api/auth/...`, but the `mcp()` plugin answers at the site root. Fixed by passing the request through unchanged.
4. **ChatGPT didn't show the sign-in page.** Not a bug: the browser was already signed in to the server from connecting Claude, so it went straight on. ChatGPT then showed my note.

## Test results
29 tests pass, in the Workers runtime through the real `/mcp` endpoint, with the real D1 migrations applied:
- `test/notes.test.ts` (6), `test/resources.test.ts` (4), `test/prompts.test.ts` (3): the step 3 tests, now as a signed-in user ✅
- `test/auth.test.ts` (16):
  - no token → 401 with `resource_metadata` ✅
  - a token for another server (wrong audience) → 401 ✅
  - a valid token for a company the user doesn't belong to → 403 ✅
  - protected-resource and authorization-server metadata served, with CIMD supported ✅
  - **user B can't read, list or delete user A's note** ✅
  - the same user's notes are separate in two companies ✅
  - an admin can list members; a member gets a 403-style error ✅
  - a removed member is refused on the very next call with the same token ✅
  - the CIMD fetcher refuses 301/302/303/307/308, lets 304 through, and refuses HTTP, `localhost` and IP addresses ✅

The test tokens are signed by the same `jwt()` plugin with the same issuer and audience as real ones. The real sign-in flow was tested by hand in Claude and ChatGPT (below); that is how bug 2 was found, because the tests don't run the browser sign-in.

## Clients
- **Claude** (`claude.png`): connector "Step 04 Notes" → sign-in page → created an account → Allow → "Save a note: Meeting with Sana at Lahore Traders, she wants 20 cartons by Friday." → "Used Step 04 Notes: Save a new note". Before that, "What notes do I have?" showed the step 4 connector had no notes: a new user starts empty.
- **ChatGPT** (`chatgpt.png`): connector "Step 04 Notes" with OAuth → "What notes do I have?" → "Meeting with Sana", the note saved from Claude, because both are signed in as the same user.

## Security review
- **Tokens:** signature, issuer, audience (this server's `/mcp` only), expiry and `azp` checked on every request by `requireMcpAuth`; the role is re-checked in D1 on every request.
- **Redirect URIs:** stored per client from its metadata document (Claude: `https://claude.ai/api/mcp/auth_callback`); Better Auth only redirects to a registered URI.
- **Secrets:** `BETTER_AUTH_SECRET` is a Wrangler secret, generated randomly and never printed; locally it lives in the git-ignored `.dev.vars`. Only `.dev.vars.example` is committed.
- **CORS and pages:** the sign-in and consent pages send a strict CSP and `X-Frame-Options: DENY`, and only call the same origin.
- **Still open (known limits):** no email verification and no rate limit on sign-in yet; `allowUnauthenticatedClientRegistration` is on for the DCR fallback (both clients use CIMD, so it could be turned off later); SSO (optional prompt 9) isn't added.

## How to run, test and deploy
Run these from inside `step-04-auth/`.

```bash
npm install
cp .dev.vars.example .dev.vars        # then put a random BETTER_AUTH_SECRET in it
npx wrangler d1 migrations apply learn-mcp-step-04-auth --local
npm run dev          # http://localhost:8787/mcp
npm test
npm run typecheck
npx wrangler d1 migrations apply learn-mcp-step-04-auth --remote
npx wrangler secret put BETTER_AUTH_SECRET
npm run deploy
```

To regenerate the auth schema after changing Better Auth plugins: change `auth-schema.config.ts` to match, then `npx auth generate --config auth-schema.config.ts --output migrations/000N_name.sql`.

## Practice questions
Practice: not answered yet

## Reflection
- **Learned:** I learned how login works on my server. Now if anybody new connects to my notes server in Claude, it shows them the login page first. The token is like an entry card: it says who I am and which company I'm in, and the server gives only my notes.
- **Hard:** The first connect gave an error. I signed up, but the server made my company a second too late, so my card said who I was but had no company, and the server didn't let me in. The fix: if the card has no company, the server looks up my company in the database first.
- **Next on my own:** I want to learn widgets (step 9), the little apps that show inside Claude.
