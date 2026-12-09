// The ten business questions the model may ask. Each is a FIXED query that we wrote and
// reviewed. The model only picks a question by name and may pass a year and a limit; it can
// never send SQL. Every query is scoped to the caller's company with `org_id = $1`.
//
// Parameters, always in this order: $1 = the company (from the verified token),
// then $2 = year and $3 = limit when the question's `params` lists them.
// Money is summed as numeric (exact) and only cast to float8 at the end, for JSON.

export const QUESTION_NAMES = [
  "monthly_revenue",
  "top_products",
  "best_customers",
  "revenue_by_category",
  "revenue_by_city",
  "average_order_value",
  "orders_per_customer",
  "slow_movers",
  "price_changes",
  "recent_orders",
] as const;

export type QuestionName = (typeof QUESTION_NAMES)[number];

type Question = { summary: string; params: ("year" | "limit")[]; sql: string };

// Reused filter: all years when no year is given, otherwise just that one.
const inYear = (column: string, param: string) => `(${param}::int IS NULL OR extract(year FROM ${column}) = ${param}::int)`;

export const QUESTIONS: Record<QuestionName, Question> = {
  monthly_revenue: {
    summary: "Revenue and number of orders for each month",
    params: ["year"],
    sql: `
      SELECT to_char(date_trunc('month', o.order_date), 'YYYY-MM') AS month,
             count(DISTINCT o.order_id)::int                       AS orders,
             round(sum(i.quantity * i.unit_price), 2)::float8      AS revenue
      FROM orders o
      JOIN order_items i ON i.org_id = o.org_id AND i.order_id = o.order_id
      WHERE o.org_id = $1 AND ${inYear("o.order_date", "$2")}
      GROUP BY 1
      ORDER BY 1`,
  },
  top_products: {
    summary: "Products that brought in the most revenue",
    params: ["year", "limit"],
    sql: `
      SELECT p.name AS product, c.name AS category,
             sum(i.quantity)::int                             AS units_sold,
             round(sum(i.quantity * i.unit_price), 2)::float8 AS revenue
      FROM order_items i
      JOIN orders o     ON o.org_id = i.org_id AND o.order_id = i.order_id
      JOIN products p   ON p.org_id = i.org_id AND p.product_id = i.product_id
      JOIN categories c ON c.org_id = p.org_id AND c.category_id = p.category_id
      WHERE i.org_id = $1 AND ${inYear("o.order_date", "$2")}
      GROUP BY p.name, c.name
      ORDER BY revenue DESC, product
      LIMIT $3`,
  },
  best_customers: {
    summary: "Customers who spent the most",
    params: ["year", "limit"],
    sql: `
      SELECT cu.name AS customer, cu.city,
             count(DISTINCT o.order_id)::int                  AS orders,
             round(sum(i.quantity * i.unit_price), 2)::float8 AS revenue
      FROM orders o
      JOIN customers cu  ON cu.org_id = o.org_id AND cu.customer_id = o.customer_id
      JOIN order_items i ON i.org_id = o.org_id AND i.order_id = o.order_id
      WHERE o.org_id = $1 AND ${inYear("o.order_date", "$2")}
      GROUP BY cu.name, cu.city
      ORDER BY revenue DESC, customer
      LIMIT $3`,
  },
  revenue_by_category: {
    summary: "Revenue and units sold for each product category",
    params: ["year"],
    sql: `
      SELECT c.name AS category,
             sum(i.quantity)::int                             AS units_sold,
             round(sum(i.quantity * i.unit_price), 2)::float8 AS revenue
      FROM order_items i
      JOIN orders o     ON o.org_id = i.org_id AND o.order_id = i.order_id
      JOIN products p   ON p.org_id = i.org_id AND p.product_id = i.product_id
      JOIN categories c ON c.org_id = p.org_id AND c.category_id = p.category_id
      WHERE i.org_id = $1 AND ${inYear("o.order_date", "$2")}
      GROUP BY c.name
      ORDER BY revenue DESC`,
  },
  revenue_by_city: {
    summary: "Revenue by the customer's current city",
    params: ["year"],
    sql: `
      SELECT cu.city,
             count(DISTINCT cu.customer_id)::int              AS customers,
             round(sum(i.quantity * i.unit_price), 2)::float8 AS revenue
      FROM orders o
      JOIN customers cu  ON cu.org_id = o.org_id AND cu.customer_id = o.customer_id
      JOIN order_items i ON i.org_id = o.org_id AND i.order_id = o.order_id
      WHERE o.org_id = $1 AND ${inYear("o.order_date", "$2")}
      GROUP BY cu.city
      ORDER BY revenue DESC`,
  },
  average_order_value: {
    summary: "Number of orders, total revenue and the average order value",
    params: ["year"],
    sql: `
      SELECT count(*)::int                         AS orders,
             round(sum(t.total), 2)::float8        AS revenue,
             round(avg(t.total), 2)::float8        AS average_order_value
      FROM (
        SELECT o.order_id, sum(i.quantity * i.unit_price) AS total
        FROM orders o
        JOIN order_items i ON i.org_id = o.org_id AND i.order_id = o.order_id
        WHERE o.org_id = $1 AND ${inYear("o.order_date", "$2")}
        GROUP BY o.order_id
      ) t`,
  },
  orders_per_customer: {
    summary: "How often each customer orders, with their first and last order",
    params: ["year", "limit"],
    sql: `
      SELECT cu.name AS customer,
             count(*)::int                       AS orders,
             to_char(min(o.order_date), 'YYYY-MM-DD') AS first_order,
             to_char(max(o.order_date), 'YYYY-MM-DD') AS last_order
      FROM orders o
      JOIN customers cu ON cu.org_id = o.org_id AND cu.customer_id = o.customer_id
      WHERE o.org_id = $1 AND ${inYear("o.order_date", "$2")}
      GROUP BY cu.name
      ORDER BY orders DESC, customer
      LIMIT $3`,
  },
  slow_movers: {
    summary: "Products that sold the fewest units (including any that sold none)",
    params: ["year", "limit"],
    sql: `
      SELECT p.name AS product,
             coalesce(sum(i.quantity) FILTER (WHERE o.order_id IS NOT NULL), 0)::int AS units_sold
      FROM products p
      LEFT JOIN order_items i ON i.org_id = p.org_id AND i.product_id = p.product_id
      LEFT JOIN orders o      ON o.org_id = i.org_id AND o.order_id = i.order_id
                             AND ${inYear("o.order_date", "$2")}
      WHERE p.org_id = $1
      GROUP BY p.name
      ORDER BY units_sold, product
      LIMIT $3`,
  },
  price_changes: {
    summary: "Products sold at a price different from today's list price (the price kept on each order line)",
    params: ["year"],
    sql: `
      SELECT p.name AS product,
             p.list_price::float8                                         AS list_price,
             array_agg(DISTINCT i.unit_price::float8 ORDER BY i.unit_price::float8) AS prices_sold_at,
             to_char(max(o.order_date) FILTER (WHERE i.unit_price <> p.list_price), 'YYYY-MM-DD') AS last_sold_at_old_price
      FROM products p
      JOIN order_items i ON i.org_id = p.org_id AND i.product_id = p.product_id
      JOIN orders o      ON o.org_id = i.org_id AND o.order_id = i.order_id
      WHERE p.org_id = $1 AND ${inYear("o.order_date", "$2")}
      GROUP BY p.name, p.list_price
      HAVING bool_or(i.unit_price <> p.list_price)
      ORDER BY product`,
  },
  recent_orders: {
    summary: "The most recent orders with their customer and total",
    params: ["year", "limit"],
    sql: `
      SELECT o.order_ref,
             to_char(o.order_date, 'YYYY-MM-DD')              AS order_date,
             cu.name                                          AS customer,
             count(*)::int                                    AS lines,
             round(sum(i.quantity * i.unit_price), 2)::float8 AS total
      FROM orders o
      JOIN customers cu  ON cu.org_id = o.org_id AND cu.customer_id = o.customer_id
      JOIN order_items i ON i.org_id = o.org_id AND i.order_id = o.order_id
      WHERE o.org_id = $1 AND ${inYear("o.order_date", "$2")}
      GROUP BY o.order_id, o.order_ref, o.order_date, cu.name
      ORDER BY o.order_date DESC, o.order_ref DESC
      LIMIT $3`,
  },
};

/** The parameter list for one question: the company first, then only what its SQL uses. */
export function paramsFor(name: QuestionName, orgId: string, year: number | null, limit: number): unknown[] {
  const values = { year, limit };
  return [orgId, ...QUESTIONS[name].params.map((p) => values[p])];
}
