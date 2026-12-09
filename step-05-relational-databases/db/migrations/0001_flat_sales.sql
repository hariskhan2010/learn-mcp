-- 0001: the flat spreadsheet, exactly as Stockroom's customer exported it.
-- One row per order line, and every row repeats the customer's name, email and city and the
-- product's name, category and price. A few rows cram several products into one cell
-- ("Green Tea 200g; Cooking Oil 5L"), which is why the product, category, price and quantity
-- columns are text here: a spreadsheet cell can hold anything.
-- It lives in the "staging" schema: raw input we learn from, not the design the tools use.

CREATE SCHEMA IF NOT EXISTS staging;

CREATE TABLE staging.flat_sales (
  line_no        serial PRIMARY KEY,   -- the spreadsheet's row number
  org_id         text NOT NULL,        -- the company (tenant) this export belongs to
  order_ref      text NOT NULL,
  order_date     date NOT NULL,
  customer_name  text NOT NULL,
  customer_email text NOT NULL,
  customer_city  text NOT NULL,
  product_names  text NOT NULL,        -- usually one product, sometimes "A; B"
  categories     text NOT NULL,        -- one per product, in the same order
  unit_prices    text NOT NULL,        -- one per product
  quantities     text NOT NULL         -- one per product
);

-- A year of demo sales for the "demo" company: 150 orders in 2026, 1 to 3 lines each,
-- 8 customers and 10 products. The numbers come from simple arithmetic on the order number,
-- so every database that runs this migration gets exactly the same rows.
WITH customers(id, name, email, city) AS (
  VALUES
    (1, 'Karachi Foods',      'orders@karachifoods.example',  'Karachi'),
    (2, 'Lahore Traders',     'buying@lahoretraders.example', 'Lahore'),
    (3, 'Islamabad Mart',     'hello@islamabadmart.example',  'Islamabad'),
    (4, 'Peshawar Wholesale', 'sales@peshawarwh.example',     'Peshawar'),
    (5, 'Quetta Fresh',       'team@quettafresh.example',     'Quetta'),
    (6, 'Multan Stores',      'info@multanstores.example',    'Multan'),
    (7, 'Faisalabad Supply',  'orders@fsdsupply.example',     'Faisalabad'),
    (8, 'Hyderabad Retail',   'shop@hydretail.example',       'Hyderabad')
),
products(id, name, category, price) AS (
  VALUES
    (1,  'Basmati Rice 5kg',     'Groceries',  1850.00),
    (2,  'Cooking Oil 5L',       'Groceries',  2650.00),
    (3,  'Green Tea 200g',       'Beverages',   450.00),
    (4,  'Mango Juice 1L',       'Beverages',   320.00),
    (5,  'Dish Soap 750ml',      'Household',   380.00),
    (6,  'Laundry Powder 2kg',   'Household',  1150.00),
    (7,  'Shampoo 400ml',        'Personal Care', 890.00),
    (8,  'Toothpaste 150g',      'Personal Care', 260.00),
    (9,  'Spice Mix Box',        'Groceries',   720.00),
    (10, 'Mineral Water 12-pack','Beverages',   960.00)
),
orders AS (
  SELECT i,
         'SO-' || lpad(i::text, 4, '0')            AS ref,
         -- 37 shares no factor with 365, so the 150 orders land on 150 different days across the year.
         date '2026-01-01' + ((i * 37) % 365)      AS order_date,
         (i % 8) + 1                               AS customer_id,
         (i % 3) + 1                               AS line_count
  FROM generate_series(1, 150) AS i
)
INSERT INTO staging.flat_sales
  (org_id, order_ref, order_date, customer_name, customer_email, customer_city,
   product_names, categories, unit_prices, quantities)
SELECT 'demo', o.ref, o.order_date, c.name, c.email, c.city,
       p.name, p.category, p.price::text, (((o.i + l) % 5) + 1)::text
FROM orders o
CROSS JOIN LATERAL generate_series(1, o.line_count) AS l
JOIN customers c ON c.id = o.customer_id
JOIN products  p ON p.id = ((o.i * 3 + l * 7) % 10) + 1
ORDER BY o.i, l;

-- The mess a real spreadsheet collects. Each one is an anomaly the normal forms will remove.

-- 1. Lahore Traders moved to Islamabad in July, but only the newer rows were typed with the
--    new city: the same customer now has two cities (an UPDATE anomaly).
UPDATE staging.flat_sales
SET customer_city = 'Islamabad'
WHERE customer_name = 'Lahore Traders' AND order_date >= date '2026-07-01';

-- 2. Someone filed Green Tea under "Groceries" on a few rows: one product, two categories.
UPDATE staging.flat_sales
SET categories = 'Groceries'
WHERE product_names = 'Green Tea 200g' AND line_no % 4 = 0;

-- 3. Cooking oil went up in price in October. This one is NOT a mistake: each sale must keep
--    the price it was sold at, which is why order lines keep their own unit_price later.
UPDATE staging.flat_sales
SET unit_prices = '2890.00'
WHERE product_names = 'Cooking Oil 5L' AND order_date >= date '2026-10-01';

-- 4. A few orders where several products were typed into one cell (breaks 1NF).
INSERT INTO staging.flat_sales
  (org_id, order_ref, order_date, customer_name, customer_email, customer_city,
   product_names, categories, unit_prices, quantities)
VALUES
  ('demo', 'SO-0151', date '2026-12-01', 'Karachi Foods', 'orders@karachifoods.example', 'Karachi',
   'Green Tea 200g; Cooking Oil 5L', 'Beverages; Groceries', '450.00; 2890.00', '4; 2'),
  ('demo', 'SO-0152', date '2026-12-03', 'Multan Stores', 'info@multanstores.example', 'Multan',
   'Dish Soap 750ml; Laundry Powder 2kg; Toothpaste 150g', 'Household; Household; Personal Care', '380.00; 1150.00; 260.00', '6; 2; 10'),
  ('demo', 'SO-0153', date '2026-12-05', 'Quetta Fresh', 'team@quettafresh.example', 'Quetta',
   'Mango Juice 1L; Mineral Water 12-pack', 'Beverages; Beverages', '320.00; 960.00', '12; 3');
