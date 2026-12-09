-- 0004: THIRD NORMAL FORM (3NF): the design the tools use.
-- Rule: no column depends on another non-key column. Each fact is stored once, in the table
-- it describes.
-- What breaks it in the 2NF tables:
--   * staging.orders_2nf: customer_email and customer_city depend on the customer, not on the
--     order. That is why Lahore Traders could end up with two cities.
--   * staging.order_lines_2nf: category depends on the product, not on the order line. That
--     is why Green Tea could be "Beverages" on one line and "Groceries" on another.
-- Fix: customers, categories and products get their own tables, and orders and order lines
-- point at them by key.
--
-- The company (org_id) is part of EVERY key, and every foreign key includes it, so a row can
-- never point at another company's row (book lesson 19.7). The rows live in the public
-- schema; staging stays as the raw input we learned from.

CREATE TABLE customers (
  org_id      text   NOT NULL,
  customer_id bigint GENERATED ALWAYS AS IDENTITY,
  name        text   NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  email       text   NOT NULL CHECK (email LIKE '%@%'),
  city        text   NOT NULL,
  PRIMARY KEY (org_id, customer_id),
  UNIQUE (org_id, email)            -- one customer record per email within a company
);

CREATE TABLE categories (
  org_id      text   NOT NULL,
  category_id bigint GENERATED ALWAYS AS IDENTITY,
  name        text   NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  PRIMARY KEY (org_id, category_id),
  UNIQUE (org_id, name)
);

CREATE TABLE products (
  org_id      text          NOT NULL,
  product_id  bigint        GENERATED ALWAYS AS IDENTITY,
  name        text          NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  category_id bigint        NOT NULL,
  list_price  numeric(10,2) NOT NULL CHECK (list_price >= 0),   -- today's catalog price
  PRIMARY KEY (org_id, product_id),
  UNIQUE (org_id, name),
  FOREIGN KEY (org_id, category_id) REFERENCES categories (org_id, category_id)
);

CREATE TABLE orders (
  org_id      text   NOT NULL,
  order_id    bigint GENERATED ALWAYS AS IDENTITY,
  order_ref   text   NOT NULL,
  order_date  date   NOT NULL,
  customer_id bigint NOT NULL,
  PRIMARY KEY (org_id, order_id),
  UNIQUE (org_id, order_ref),
  FOREIGN KEY (org_id, customer_id) REFERENCES customers (org_id, customer_id)
);

CREATE TABLE order_items (
  org_id     text          NOT NULL,
  order_id   bigint        NOT NULL,
  line_no    int           NOT NULL CHECK (line_no > 0),
  product_id bigint        NOT NULL,
  quantity   int           NOT NULL CHECK (quantity > 0),
  -- A COPY ON PURPOSE. This breaks 3NF deliberately: the price also lives on products. But a
  -- sale must keep the price it was sold at. When Cooking Oil went from 2650 to 2890 in
  -- October, September's invoices must still say 2650.
  unit_price numeric(10,2) NOT NULL CHECK (unit_price >= 0),
  PRIMARY KEY (org_id, order_id, line_no),
  FOREIGN KEY (org_id, order_id)   REFERENCES orders   (org_id, order_id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, product_id) REFERENCES products (org_id, product_id)
);

-- Indexes for the joins and filters the business questions use.
CREATE INDEX orders_by_date      ON orders (org_id, order_date);
CREATE INDEX orders_by_customer  ON orders (org_id, customer_id);
CREATE INDEX items_by_product    ON order_items (org_id, product_id);

-- Moves one company's 2NF rows into the 3NF tables. Where the old spreadsheet disagreed with
-- itself, one rule decides, and NOTES.md explains it:
--   * a customer's city is the city on their most recent order (Lahore Traders -> Islamabad)
--   * a product's category is the one used on most of its lines (Green Tea -> Beverages)
--   * a product's list price is the price on its most recent sale (Cooking Oil -> 2890)
CREATE FUNCTION staging.to_3nf(target_org text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO customers (org_id, name, email, city)
  SELECT DISTINCT ON (customer_email)
         org_id, customer_name, customer_email, customer_city
  FROM staging.orders_2nf
  WHERE org_id = target_org
  ORDER BY customer_email, order_date DESC, order_ref DESC;

  INSERT INTO categories (org_id, name)
  SELECT DISTINCT org_id, category
  FROM staging.order_lines_2nf
  WHERE org_id = target_org;

  INSERT INTO products (org_id, name, category_id, list_price)
  SELECT target_org, p.product_name, c.category_id, p.latest_price
  FROM (
    SELECT l.product_name,
           mode() WITHIN GROUP (ORDER BY l.category) AS main_category,
           (array_agg(l.unit_price ORDER BY o.order_date DESC, o.order_ref DESC))[1] AS latest_price
    FROM staging.order_lines_2nf l
    JOIN staging.orders_2nf o USING (org_id, order_ref)
    WHERE l.org_id = target_org
    GROUP BY l.product_name
  ) p
  JOIN categories c ON c.org_id = target_org AND c.name = p.main_category;

  INSERT INTO orders (org_id, order_ref, order_date, customer_id)
  SELECT o.org_id, o.order_ref, o.order_date, c.customer_id
  FROM staging.orders_2nf o
  JOIN customers c ON c.org_id = o.org_id AND c.email = o.customer_email
  WHERE o.org_id = target_org
  ORDER BY o.order_ref;

  INSERT INTO order_items (org_id, order_id, line_no, product_id, quantity, unit_price)
  SELECT l.org_id, o.order_id, l.line_no, p.product_id, l.quantity, l.unit_price
  FROM staging.order_lines_2nf l
  JOIN orders   o ON o.org_id = l.org_id AND o.order_ref = l.order_ref
  JOIN products p ON p.org_id = l.org_id AND p.name = l.product_name
  WHERE l.org_id = target_org;
$$;

SELECT staging.to_3nf('demo');

-- Copies the demo company's spreadsheet into another company and runs it through all three
-- forms, so a signed-in account has data to ask about. Used by `npm run seed`. Safe to run
-- twice: it does nothing if that company already has orders.
CREATE FUNCTION staging.seed_company(target_org text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  IF target_org = 'demo' THEN
    RETURN 'skipped: "demo" is the sample company itself';
  END IF;
  IF EXISTS (SELECT 1 FROM orders WHERE org_id = target_org) THEN
    RETURN 'skipped: this company already has sales data';
  END IF;

  INSERT INTO staging.flat_sales
    (org_id, order_ref, order_date, customer_name, customer_email, customer_city,
     product_names, categories, unit_prices, quantities)
  SELECT target_org, order_ref, order_date, customer_name, customer_email, customer_city,
         product_names, categories, unit_prices, quantities
  FROM staging.flat_sales
  WHERE org_id = 'demo'
  ORDER BY line_no;

  PERFORM staging.to_1nf(target_org);
  PERFORM staging.to_2nf(target_org);
  PERFORM staging.to_3nf(target_org);
  RETURN 'seeded';
END;
$$;
