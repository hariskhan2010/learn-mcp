// Fetches a Client ID Metadata Document: the JSON an AI app publishes at its client_id URL
// (for example https://chatgpt.com/oauth/client.json).
//
// The document's URL comes from the outside world, so this fetch must not be turned against us
// (server-side request forgery). Better Auth's ready-made fetcher is Node-only, so this is the
// Workers version:
// - HTTPS only, and never to a bare IP address or a local name.
// - Redirects are refused (301, 302, 303, 307, 308): the document must live at the URL itself.
// - 304 Not Modified passes through, because Better Auth revalidates a cached document
//   with If-None-Match.
// A Worker's fetch can't reach private networks, which covers the DNS checks a Node server needs.

const BLOCKED_HOSTS = /^(localhost|.*\.localhost|.*\.local|.*\.internal)$/i;
const IP_LITERAL = /^(\d{1,3}(\.\d{1,3}){3}|\[.*\])$/;

export async function fetchClientMetadataDocument(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : input.toString());
  if (url.protocol !== "https:") throw new Error("Client metadata documents must be fetched over HTTPS.");
  if (BLOCKED_HOSTS.test(url.hostname) || IP_LITERAL.test(url.hostname)) {
    throw new Error("Client metadata documents must be on a public host name.");
  }

  const response = await fetch(input, { ...init, redirect: "manual" });
  if ([301, 302, 303, 307, 308].includes(response.status)) {
    throw new Error("Client metadata document redirected; redirects are refused.");
  }
  return response;
}
