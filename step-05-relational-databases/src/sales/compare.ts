// compare_designs: the same question asked of the old flat spreadsheet (staging.flat_sales)
// and of the normalized tables, so the model can show WHY normalization matters.
// Fixed SQL only, scoped to the caller's company with org_id = $1.
import type { Db } from "../db";

export const TOPICS = ["customer_cities", "product_categories", "product_prices", "total_revenue"] as const;
export type Topic = (typeof TOPICS)[number];

type Row = Record<string, unknown>;
export type Comparison = { topic: Topic; flat: Row[]; normalized: Row[]; findings: string[] };

export async function compareDesigns(db: Db, orgId: string, topic: Topic): Promise<Comparison> {
  switch (topic) {
    case "customer_cities": {
      const flat = await db.rows<{ customer: string; cities: string[]; spreadsheet_rows: number }>(
        `SELECT customer_name AS customer,
                array_agg(DISTINCT customer_city ORDER BY customer_city) AS cities,
                count(*)::int AS spreadsheet_rows
         FROM staging.flat_sales WHERE org_id = $1
         GROUP BY customer_name ORDER BY customer_name`,
        [orgId],
      );
      const normalized = await db.rows(`SELECT name AS customer, city FROM customers WHERE org_id = $1 ORDER BY name`, [orgId]);
      const findings = flat
        .filter((r) => r.cities.length > 1)
        .map(
          (r) =>
            `Update anomaly: in the spreadsheet ${r.customer} has ${r.cities.length} cities (${r.cities.join(", ")}) across ${r.spreadsheet_rows} rows, because the city is repeated on every row and the move was only typed into some of them. In the customers table it is one row with one city.`,
        );
      return { topic, flat, normalized, findings: findings.length ? findings : ["No customer has conflicting cities."] };
    }

    case "product_categories": {
      const flat = await db.rows<{ product_cell: string; categories: string[]; spreadsheet_rows: number }>(
        `SELECT product_names AS product_cell,
                array_agg(DISTINCT categories ORDER BY categories) AS categories,
                count(*)::int AS spreadsheet_rows
         FROM staging.flat_sales WHERE org_id = $1
         GROUP BY product_names ORDER BY product_names`,
        [orgId],
      );
      const normalized = await db.rows(
        `SELECT p.name AS product, c.name AS category
         FROM products p JOIN categories c ON c.org_id = p.org_id AND c.category_id = p.category_id
         WHERE p.org_id = $1 ORDER BY p.name`,
        [orgId],
      );
      const findings = [
        ...flat
          .filter((r) => r.product_cell.includes(";"))
          .map((r) => `1NF violation: one cell holds several products ("${r.product_cell}"), so this row can't be grouped, filtered or summed by product.`),
        ...flat
          .filter((r) => !r.product_cell.includes(";") && r.categories.length > 1)
          .map((r) => `Inconsistent data: "${r.product_cell}" is filed under ${r.categories.length} categories (${r.categories.join(", ")}), because the category is repeated on every row. In the products table each product has exactly one category.`),
      ];
      return { topic, flat, normalized, findings: findings.length ? findings : ["No conflicting categories found."] };
    }

    case "product_prices": {
      const flat = await db.rows(
        `SELECT product_names AS product,
                array_agg(DISTINCT unit_prices ORDER BY unit_prices) AS prices_in_spreadsheet
         FROM staging.flat_sales WHERE org_id = $1 AND product_names NOT LIKE '%;%'
         GROUP BY product_names ORDER BY product_names`,
        [orgId],
      );
      const normalized = await db.rows<{ product: string; list_price: number; prices_sold_at: number[] }>(
        `SELECT p.name AS product, p.list_price::float8 AS list_price,
                array_agg(DISTINCT i.unit_price::float8 ORDER BY i.unit_price::float8) AS prices_sold_at
         FROM products p
         JOIN order_items i ON i.org_id = p.org_id AND i.product_id = p.product_id
         WHERE p.org_id = $1
         GROUP BY p.name, p.list_price ORDER BY p.name`,
        [orgId],
      );
      const findings = normalized
        .filter((r) => r.prices_sold_at.length > 1)
        .map(
          (r) =>
            `Not an anomaly: ${r.product} was sold at ${r.prices_sold_at.join(" and ")}. Each order line keeps the price it was sold at (order_items.unit_price, a copy on purpose), while products.list_price holds today's price (${r.list_price}), so old invoices never change when the catalog does.`,
        );
      return { topic, flat, normalized, findings: findings.length ? findings : ["Every product was always sold at one price."] };
    }

    case "total_revenue": {
      const [flat] = await db.rows<{ revenue: number | null; rows_summed: number; rows_that_cannot_be_summed: number }>(
        `SELECT round(sum(unit_prices::numeric * quantities::int) FILTER (WHERE unit_prices NOT LIKE '%;%'), 2)::float8 AS revenue,
                count(*) FILTER (WHERE unit_prices NOT LIKE '%;%')::int AS rows_summed,
                count(*) FILTER (WHERE unit_prices LIKE '%;%')::int     AS rows_that_cannot_be_summed
         FROM staging.flat_sales WHERE org_id = $1`,
        [orgId],
      );
      const [normalized] = await db.rows<{ revenue: number | null; order_lines: number }>(
        `SELECT round(sum(quantity * unit_price), 2)::float8 AS revenue, count(*)::int AS order_lines
         FROM order_items WHERE org_id = $1`,
        [orgId],
      );
      const missing = Math.round(((normalized.revenue ?? 0) - (flat.revenue ?? 0)) * 100) / 100;
      const findings =
        flat.rows_that_cannot_be_summed > 0
          ? [
              `The spreadsheet total misses ${missing} of revenue: ${flat.rows_that_cannot_be_summed} rows put several prices in one cell ("450.00; 2890.00"), and text like that can't be multiplied or summed. After 1NF every line is its own row, so the normalized total counts them.`,
            ]
          : ["Both designs give the same total."];
      return { topic, flat: [flat], normalized: [normalized], findings };
    }
  }
}
