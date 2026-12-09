import { beforeAll, describe, expect, it } from "vitest";
import { withDb } from "../src/db";
import { callTool, createUser, postMcp, type TestUser } from "./helpers";

type Rows = { rows: Record<string, unknown>[] };

/** Copies the demo company's sales into a test company, the way `npm run db:seed` does. */
async function seed(orgId: string): Promise<void> {
  await withDb((db) => db.rows("SELECT staging.seed_company($1)", [orgId]));
}

let seeded: TestUser;
beforeAll(async () => {
  seeded = await createUser("seeded");
  await seed(seeded.orgId);
});

describe("describe_schema", () => {
  it("lists the five normalized tables with their keys, and the company in every key", async () => {
    const res = await callTool("describe_schema", {}, seeded);
    expect(res.isError).toBeFalsy();
    const { tables } = res.structuredContent as { tables: { table: string; keys: { kind: string; definition: string }[] }[] };
    expect(tables.map((t) => t.table)).toEqual(["customers", "categories", "products", "orders", "order_items"]);

    const items = tables.find((t) => t.table === "order_items")!;
    expect(items.keys).toContainEqual({ kind: "primary key", definition: "PRIMARY KEY (org_id, order_id, line_no)" });
    // Every foreign key carries org_id, so a row can't point at another company's row.
    for (const fk of tables.flatMap((t) => t.keys).filter((k) => k.kind === "foreign key")) {
      expect(fk.definition).toMatch(/^FOREIGN KEY \(org_id, /);
    }
  });
});

describe("answer_business_question", () => {
  it("gives twelve months of revenue for 2026, adding up to the same total as average_order_value", async () => {
    const monthly = (await callTool("answer_business_question", { question: "monthly_revenue", year: 2026 }, seeded)).structuredContent as Rows;
    expect(monthly.rows).toHaveLength(12);
    const sum = monthly.rows.reduce((total, r) => total + (r.revenue as number), 0);

    const aov = (await callTool("answer_business_question", { question: "average_order_value", year: 2026 }, seeded)).structuredContent as Rows;
    expect(aov.rows[0].orders).toBe(153);
    expect(sum).toBeCloseTo(aov.rows[0].revenue as number, 2);
  });

  it("ranks top products by revenue and respects the limit", async () => {
    const res = (await callTool("answer_business_question", { question: "top_products", limit: 3 }, seeded)).structuredContent as Rows;
    expect(res.rows).toHaveLength(3);
    const revenues = res.rows.map((r) => r.revenue as number);
    expect(revenues).toEqual([...revenues].sort((a, b) => b - a));
  });

  it("shows Cooking Oil's price change, kept on each order line on purpose", async () => {
    const res = (await callTool("answer_business_question", { question: "price_changes" }, seeded)).structuredContent as Rows;
    expect(res.rows).toContainEqual(expect.objectContaining({ product: "Cooking Oil 5L", list_price: 2890, prices_sold_at: [2650, 2890] }));
  });

  it("answers every one of the ten questions without an error", async () => {
    const names = ["monthly_revenue", "top_products", "best_customers", "revenue_by_category", "revenue_by_city", "average_order_value", "orders_per_customer", "slow_movers", "price_changes", "recent_orders"];
    for (const question of names) {
      const res = await callTool("answer_business_question", { question }, seeded);
      expect(res.isError, question).toBeFalsy();
      expect((res.structuredContent as Rows).rows.length, question).toBeGreaterThan(0);
    }
  });

  it("never runs SQL from the model: a question that isn't one of the ten is refused", async () => {
    const res = await postMcp("tools/call", { name: "answer_business_question", arguments: { question: "SELECT * FROM customers" } }, seeded.token, "answer_business_question");
    const body = (await res.json()) as { result?: { isError?: boolean }; error?: unknown };
    expect(body.error ?? body.result?.isError).toBeTruthy();
  });
});

describe("compare_designs", () => {
  it("finds Lahore Traders' two cities in the spreadsheet and one in the customers table", async () => {
    const res = (await callTool("compare_designs", { topic: "customer_cities" }, seeded)).structuredContent as { findings: string[]; normalized: { customer: string; city: string }[] };
    expect(res.findings.join(" ")).toMatch(/Lahore Traders has 2 cities \(Islamabad, Lahore\)/);
    expect(res.normalized).toContainEqual({ customer: "Lahore Traders", city: "Islamabad" });
  });

  it("finds cells holding several products and a product filed under two categories", async () => {
    const res = (await callTool("compare_designs", { topic: "product_categories" }, seeded)).structuredContent as { findings: string[] };
    expect(res.findings.some((f) => f.startsWith("1NF violation"))).toBe(true);
    expect(res.findings.join(" ")).toMatch(/Green Tea 200g" is filed under 2 categories/);
  });

  it("shows the spreadsheet total misses the revenue in multi-product cells", async () => {
    const res = (await callTool("compare_designs", { topic: "total_revenue" }, seeded)).structuredContent as {
      flat: { revenue: number; rows_that_cannot_be_summed: number }[];
      normalized: { revenue: number }[];
    };
    expect(res.flat[0].rows_that_cannot_be_summed).toBe(3);
    expect(res.normalized[0].revenue).toBeGreaterThan(res.flat[0].revenue);
  });
});

describe("constraints enforce the design", () => {
  it("refuses an order line that points at another company's order", async () => {
    await expect(
      withDb(async (db) => {
        const [order] = await db.rows<{ order_id: string }>("SELECT order_id FROM orders WHERE org_id = 'demo' LIMIT 1");
        const [product] = await db.rows<{ product_id: string }>("SELECT product_id FROM products WHERE org_id = $1 LIMIT 1", [seeded.orgId]);
        // The order exists, but in company "demo": the foreign key includes org_id, so this fails.
        await db.rows("INSERT INTO order_items (org_id, order_id, line_no, product_id, quantity, unit_price) VALUES ($1, $2, 99, $3, 1, 10)", [seeded.orgId, order.order_id, product.product_id]);
      }),
    ).rejects.toThrow(/foreign key/);
  });

  it("refuses a negative quantity", async () => {
    await expect(
      withDb((db) => db.rows("UPDATE order_items SET quantity = -1 WHERE org_id = $1", [seeded.orgId])),
    ).rejects.toThrow(/check constraint/);
  });
});
