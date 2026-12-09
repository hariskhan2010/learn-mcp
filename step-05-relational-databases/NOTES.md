Live MCP URL: https://learn-mcp-step-05.hariskhan2010.workers.dev/mcp

# Step 05: Relational databases and normal forms with Neon

## What I built
The step 4 server (Better Auth + D1 sign-in, companies and roles), copied to `learn-mcp-step-05` with its own D1 sign-in database (`learn-mcp-step-05-auth`). The KV notes tools and the `NOTES` binding are gone; the business data now lives in **Neon Postgres**.

- **Neon:** project `my-first-project`, branch `step-05` for the deployed server, and a separate branch `step-05-test` that the tests own (they wipe and rebuild it on every run). Both have auto-delete turned off.
- **Driver:** node-postgres (`pg`), the driver Neon recommends with Hyperdrive (step 6). `src/db.ts` opens one connection per tool call and closes it, with an error listener on every client so a dropped connection is logged instead of crashing the request. No connection is ever kept between requests.
- **Secret:** the connection string is the `DATABASE_URL` Wrangler secret, and in the git-ignored `.dev.vars` for local runs. It is never in `wrangler.jsonc` or in git.
- **Migrations:** numbered SQL files in `db/migrations/`, applied by `npm run db:migrate` (`scripts/migrate.ts`). Each file runs once, in order, inside its own transaction, and is recorded in a `schema_migrations` table. A failing file is rolled back completely.
- **Seed:** `npm run db:seed -- <orgId>` copies the demo company's spreadsheet into my own company and runs it through 1NF, 2NF and 3NF, so my signed-in account has data.
- **Three read-only tools** (`src/tools/sales.ts`), all scoped to the company in the verified token:
  - `describe_schema`: tables, columns, primary and foreign keys, and what each table is for.
  - `answer_business_question`: one of ten named questions (`monthly_revenue`, `top_products`, `best_customers`, `revenue_by_category`, `revenue_by_city`, `average_order_value`, `orders_per_customer`, `slow_movers`, `price_changes`, `recent_orders`), each a fixed, parameterized query in `src/sales/questions.ts`. Optional `year` and `limit`.
  - `compare_designs`: asks one question (`customer_cities`, `product_categories`, `product_prices`, `total_revenue`) of the flat spreadsheet and of the normalized tables, and reports the anomalies.
  - The model never sends SQL. It picks a question from an enum; the SQL text is ours, and every value (company, year, limit) goes in as a `$n` parameter. All three tools set `readOnlyHint: true`.

## Tables, rows and keys (using what we built)
- A **table** holds one kind of thing: `customers` holds customers, `orders` holds orders.
- A **row** is one of those things: one customer, one order.
- A **primary key** is what identifies one row. In `orders` it is `(org_id, order_id)`: the company plus the order number.
- A **foreign key** is a column that points to a row in another table. `orders (org_id, customer_id)` points to `customers (org_id, customer_id)`, so every order belongs to a customer that exists.
- **One-to-many:** one customer has many orders; one order has many order items.
- **Many-to-many:** orders and products. One order has many products and one product is in many orders, so `order_items` sits between them.

## The flat spreadsheet and its anomalies (`0001_flat_sales.sql`)
`staging.flat_sales` is the spreadsheet as the customer exported it: 303 rows, one per order line, repeating the customer's name, email and city and the product's name, category and price on every row. Three rows put several products in one cell.

| Anomaly | What happened in the data | Query that shows it |
|---|---|---|
| **Update anomaly** | Lahore Traders moved to Islamabad in July, but only the newer rows were typed with the new city, so the same customer has two cities. | `SELECT customer_name, array_agg(DISTINCT customer_city) FROM staging.flat_sales GROUP BY 1 HAVING count(DISTINCT customer_city) > 1;` |
| **Insert anomaly** | A new product (or customer) can't be added until someone buys it: there is no row to put it in without an order. | A product with no sales simply has no row: `SELECT count(*) FROM staging.flat_sales WHERE product_names = 'New Product';` returns 0, with nowhere to store its price or category. |
| **Delete anomaly** | Deleting a customer's only orders deletes everything we knew about that customer (email, city). | `SELECT * FROM staging.flat_sales WHERE customer_name = 'Quetta Fresh';` Delete those rows and Quetta Fresh's email is gone too. |
| **Inconsistent data** | Green Tea was filed under "Groceries" on a few rows and "Beverages" on the rest. | `SELECT product_names, array_agg(DISTINCT categories) FROM staging.flat_sales GROUP BY 1;` |

## Walking through the normal forms

### First normal form (1NF), `0002_first_normal_form.sql`
- **Rule:** every cell holds one value, with no repeating groups.
- **What breaks it:** `product_names`, `categories`, `unit_prices` and `quantities` sometimes hold lists ("Green Tea 200g; Cooking Oil 5L"). You can't add up "450.00; 2890.00", and finding orders with Cooking Oil needs text searching.
- **Fix:** `staging.sales_1nf`, with one row per product line and real number types. The key is `(org_id, order_ref, line_no)`. The 303 spreadsheet rows become 307 lines.

### Second normal form (2NF), `0003_second_normal_form.sql`
- **Rule:** in a table with a composite key, every other column depends on the whole key.
- **What breaks it:** in `sales_1nf` the key is `(org_id, order_ref, line_no)`, but the order date and the customer's name, email and city depend only on `(org_id, order_ref)`, which is part of the key. So they repeat on every line of an order, and two lines could disagree.
- **Fix:** split the table in two. `staging.orders_2nf` has one row per order (153), and `staging.order_lines_2nf` has one row per line (307), pointing to its order.

### Third normal form (3NF), `0004_third_normal_form.sql`
- **Rule:** no column depends on another non-key column. Each fact is stored once, in the table it describes.
- **What breaks it:**
  - In `orders_2nf`, the email and city depend on the customer, not on the order. That's how Lahore Traders got two cities.
  - In `order_lines_2nf`, the category depends on the product, not on the line. That's how Green Tea got two categories.
- **Fix:** `customers` (8), `categories` (4), `products` (10), `orders` (153) and `order_items` (307), in the public schema.
- **Where the spreadsheet disagreed with itself, one rule decided:**
  - A customer's city is the one on their latest order: Lahore Traders is now in Islamabad.
  - A product's category is the one used on most of its lines: Green Tea is in Beverages.
  - A product's list price is the price of its latest sale: Cooking Oil is 2890.

### The copy we keep on purpose
`order_items.unit_price` breaks 3NF on purpose, because the price also lives on `products.list_price`. A sale must keep the price it was sold at. When Cooking Oil went from 2650 to 2890 in October, September's orders must still say 2650. `answer_business_question` with `price_changes` shows exactly this.

### The company in every key (book lesson 19.7)
Every table has `org_id`, every primary key starts with it, and every foreign key includes it. For example, `order_items (org_id, order_id)` references `orders (org_id, order_id)`, so an order line can never point at another company's order. A test proves the database refuses it. The constraints also include `NOT NULL` everywhere, `CHECK` (quantity > 0, prices ≥ 0, emails contain @) and `UNIQUE` (one customer per email, one product per name, one order per reference, all within a company).

## ER diagram

```mermaid
erDiagram
    customers ||--o{ orders : "places"
    orders ||--|{ order_items : "contains"
    products ||--o{ order_items : "sold as"
    categories ||--o{ products : "groups"

    customers {
        text org_id PK
        bigint customer_id PK
        text name
        text email "UNIQUE per company"
        text city
    }
    categories {
        text org_id PK
        bigint category_id PK
        text name "UNIQUE per company"
    }
    products {
        text org_id PK
        bigint product_id PK
        text name "UNIQUE per company"
        bigint category_id FK
        numeric list_price "today's price"
    }
    orders {
        text org_id PK
        bigint order_id PK
        text order_ref "UNIQUE per company"
        date order_date
        bigint customer_id FK
    }
    order_items {
        text org_id PK
        bigint order_id PK
        int line_no PK
        bigint product_id FK
        int quantity "CHECK > 0"
        numeric unit_price "copy on purpose"
    }
```

## Tests
27 tests pass. They run in the Workers runtime against a real Postgres: the `step-05-test` Neon branch, wiped and re-migrated from scratch before every run, not a mock (`test/global-setup.ts`). A safety check refuses to run if the test URL points at the same branch as `DATABASE_URL`.

- `test/sales.test.ts` (11):
  - `describe_schema` lists the five tables, and every foreign key starts with `org_id`.
  - 12 months of 2026 revenue add up to the `average_order_value` total (153 orders).
  - Top products are ranked by revenue and respect the limit.
  - `price_changes` shows Cooking Oil sold at 2650 and 2890.
  - All ten questions answer without an error.
  - A "question" that is really SQL is refused.
  - `compare_designs` finds Lahore Traders' two cities, the multi-product cells, Green Tea's two categories, and the revenue the flat total misses.
  - The database refuses an order line pointing at another company's order (foreign key), and a negative quantity (check constraint).
- `test/auth.test.ts` (16): the step 4 auth tests, with the notes isolation tests replaced by sales:
  - another company sees none of this company's customers, orders or spreadsheet rows
  - the same user sees different data in two companies (the company comes from the token)

## Clients
- **Claude** (`claude.png`): "Who are my best customers?" → *Used Step 05 Sales: Answer a business question* → Quetta Fresh first (PKR 147,250, 20 orders), then Islamabad Mart. Lahore Traders shows in Islamabad, its one city after 3NF.
- **ChatGPT** (`chatgpt.png`): the same question gave the same ranking: Quetta Fresh first, PKR 997,750 total across 8 customers and 153 orders.

## Problems and how they were fixed
1. **Every order fell on only 5 dates.** The sample data used `(i * 73) % 365` for the day, and 73 × 5 = 365, so only 6 months had sales. The "12 months" test caught it before anything was deployed. Changed to 37, which shares no factor with 365.
2. **Deployed server: "the database was unreachable".** The tests passed locally, but the live server failed. When the secret was piped into `wrangler secret put` from PowerShell, an invisible line break was added to the end of the connection string. Re-uploading it from a file with no line break fixed it.

## How to run, test and deploy
Run these from inside `step-05-relational-databases/`.

```bash
npm install
cp .dev.vars.example .dev.vars      # fill in BETTER_AUTH_SECRET, DATABASE_URL, TEST_DATABASE_URL
npm run db:migrate                  # applies db/migrations/ to DATABASE_URL
npm test                            # wipes and rebuilds TEST_DATABASE_URL, then runs every test
npm run typecheck
npx wrangler d1 migrations apply learn-mcp-step-05-auth --remote
npx wrangler secret put DATABASE_URL      # paste it; don't pipe it from PowerShell
npx wrangler secret put BETTER_AUTH_SECRET
npm run deploy
npm run db:seed -- <your orgId>     # after you sign up through Claude
```

## Practice questions
Practice: not answered yet

## Reflection
- **Learned:** Normalization: write each fact one time. If we write it in many places it will make you confused, like Lahore Traders having two cities, and if you write it in proper 1 time it's very very better than writing it again and again.
- **Hard:** Claude said the sales database was unreachable. The database password was uploaded to Cloudflare with a hidden "Enter" (new line) at the end, so the server's password was wrong by one invisible character and the database said "no". The fix was to upload it again without the hidden Enter.
- **Next on my own:** I want to learn how to write SQL myself.
