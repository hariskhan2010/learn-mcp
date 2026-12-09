import { exports } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchClientMetadataDocument } from "../src/auth/cimd-fetch";
import { withDb } from "../src/db";
import { addMember, callTool, createUser, postMcp, signToken } from "./helpers";

type Rows = { rows: Record<string, unknown>[] };

describe("the /mcp endpoint is protected", () => {
  it("answers 401 with a pointer to the protected-resource metadata when there is no token", async () => {
    const res = await postMcp("tools/list", {});
    expect(res.status).toBe(401);
    expect(res.headers.get("WWW-Authenticate")).toMatch(/resource_metadata=/);
  });

  it("refuses a token made for a different server (wrong audience)", async () => {
    const user = await createUser("aud");
    const token = await signToken({ sub: user.userId, org: user.orgId, aud: "https://other-server.example/mcp" });
    const res = await postMcp("tools/list", {}, token);
    expect(res.status).toBe(401);
  });

  it("refuses a valid token for a company the user doesn't belong to", async () => {
    const alice = await createUser("alice");
    const bob = await createUser("bob");
    // Bob's token claims Alice's company: signed correctly, but he isn't a member there.
    const token = await signToken({ sub: bob.userId, org: alice.orgId });
    const res = await postMcp("tools/list", {}, token);
    expect(res.status).toBe(403);
  });
});

describe("discovery", () => {
  it("serves the protected-resource metadata naming this server's /mcp", async () => {
    const res = await exports.default.fetch(new Request("http://localhost/.well-known/oauth-protected-resource/mcp", { headers: { Host: "localhost" } }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { resource: string; authorization_servers: string[] };
    expect(body.resource).toBe("http://localhost/mcp");
    expect(body.authorization_servers.length).toBeGreaterThan(0);
  });

  it("serves the authorization-server metadata, with Client ID Metadata Documents supported", async () => {
    const res = await exports.default.fetch(new Request("http://localhost/.well-known/oauth-authorization-server/api/auth", { headers: { Host: "localhost" } }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { issuer: string; client_id_metadata_document_supported?: boolean };
    expect(body.issuer).toContain("http://localhost");
    expect(body.client_id_metadata_document_supported).toBe(true);
  });
});

describe("each company sees only its own sales", () => {
  it("gives another company none of this company's customers, orders or spreadsheet rows", async () => {
    const alice = await createUser("alice");
    const bob = await createUser("bob");
    await withDb((db) => db.rows("SELECT staging.seed_company($1)", [alice.orgId]));

    const aliceCustomers = await callTool("answer_business_question", { question: "best_customers" }, alice);
    expect((aliceCustomers.structuredContent as Rows).rows.length).toBeGreaterThan(0);

    // Bob's company has no sales, so every question comes back empty: nothing of Alice's leaks.
    for (const question of ["best_customers", "recent_orders", "average_order_value"]) {
      const res = await callTool("answer_business_question", { question }, bob);
      const rows = (res.structuredContent as Rows).rows;
      expect(rows.every((r) => !r.revenue && !r.customer), question).toBe(true);
    }
    const flat = await callTool("compare_designs", { topic: "customer_cities" }, bob);
    expect((flat.structuredContent as { flat: unknown[] }).flat).toEqual([]);
  });

  it("uses the company in the token, not the user: the same user sees different data in two companies", async () => {
    const alice = await createUser("alice");
    const other = await createUser("owner");
    await addMember(alice.userId, other.orgId, "member");
    await withDb((db) => db.rows("SELECT staging.seed_company($1)", [alice.orgId]));
    const inOther = { ...alice, orgId: other.orgId, token: await signToken({ sub: alice.userId, org: other.orgId }) };

    const home = await callTool("answer_business_question", { question: "recent_orders" }, alice);
    const away = await callTool("answer_business_question", { question: "recent_orders" }, inOther);
    expect((home.structuredContent as Rows).rows.length).toBeGreaterThan(0);
    expect((away.structuredContent as Rows).rows).toEqual([]);
  });
});
describe("roles", () => {
  it("lets an admin list company members, and refuses a member with a 403-style error", async () => {
    const admin = await createUser("admin");
    const member = await createUser("member");
    await addMember(member.userId, admin.orgId, "member");
    const memberInAdminsCompany = { ...member, orgId: admin.orgId, token: await signToken({ sub: member.userId, org: admin.orgId }) };

    const ok = await callTool("list_company_members", {}, admin);
    expect(ok.isError).toBeFalsy();
    expect((ok.structuredContent as { members: unknown[] }).members).toHaveLength(2);

    const denied = await callTool("list_company_members", {}, memberInAdminsCompany);
    expect(denied.isError).toBe(true);
    expect(denied.content[0].text).toMatch(/403/);
  });

  it("applies a removal on the very next call, even with the same token", async () => {
    const admin = await createUser("admin");
    const member = await createUser("member");
    await addMember(member.userId, admin.orgId, "member");
    const token = await signToken({ sub: member.userId, org: admin.orgId });
    expect((await postMcp("tools/list", {}, token)).status).toBe(200);

    const { env } = await import("cloudflare:workers");
    await env.DB.prepare(`DELETE FROM "member" WHERE "userId" = ? AND "organizationId" = ?`).bind(member.userId, admin.orgId).run();
    expect((await postMcp("tools/list", {}, token)).status).toBe(403);
  });
});

describe("the Client ID Metadata Document fetcher", () => {
  afterEach(() => vi.restoreAllMocks());

  for (const status of [301, 302, 303, 307, 308]) {
    it(`refuses a ${status} redirect`, async () => {
      vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status, headers: { Location: "https://evil.example/" } }));
      await expect(fetchClientMetadataDocument("https://app.example/client.json")).rejects.toThrow(/redirect/i);
    });
  }

  it("lets 304 Not Modified through, for revalidating a cached document", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 304 }));
    const res = await fetchClientMetadataDocument("https://app.example/client.json", { headers: { "If-None-Match": '"v1"' } });
    expect(res.status).toBe(304);
  });

  it("refuses plain HTTP, local names and IP addresses", async () => {
    await expect(fetchClientMetadataDocument("http://app.example/client.json")).rejects.toThrow(/HTTPS/);
    await expect(fetchClientMetadataDocument("https://localhost/client.json")).rejects.toThrow(/public host/);
    await expect(fetchClientMetadataDocument("https://169.254.169.254/client.json")).rejects.toThrow(/public host/);
  });
});
