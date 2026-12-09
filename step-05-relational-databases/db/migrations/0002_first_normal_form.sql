-- 0002: FIRST NORMAL FORM (1NF)
-- Rule: every cell holds ONE value, and there are no repeating groups.
-- What breaks it in staging.flat_sales: product_names, categories, unit_prices and quantities
-- sometimes hold lists ("Green Tea 200g; Cooking Oil 5L"). You can't sum "450.00; 2890.00",
-- and "which orders contain Cooking Oil?" needs string searching instead of a simple WHERE.
-- Fix: one row per product line, with real numeric types. The key becomes
-- (org_id, order_ref, line_no): the company, the order and the line within it.

CREATE TABLE staging.sales_1nf (
  org_id         text          NOT NULL,
  order_ref      text          NOT NULL,
  line_no        int           NOT NULL,
  order_date     date          NOT NULL,
  customer_name  text          NOT NULL,
  customer_email text          NOT NULL,
  customer_city  text          NOT NULL,
  product_name   text          NOT NULL,
  category       text          NOT NULL,
  unit_price     numeric(10,2) NOT NULL CHECK (unit_price >= 0),
  quantity       int           NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (org_id, order_ref, line_no)
);

-- Splits one company's spreadsheet rows into 1NF rows. A function, so the same step can
-- load another company later (the seed script and the tests use it).
CREATE FUNCTION staging.to_1nf(target_org text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO staging.sales_1nf
  SELECT f.org_id,
         f.order_ref,
         row_number() OVER (PARTITION BY f.org_id, f.order_ref ORDER BY f.line_no, item.pos)::int,
         f.order_date,
         f.customer_name,
         f.customer_email,
         f.customer_city,
         trim(item.product),
         trim(split_part(f.categories,  ';', item.pos::int)),
         trim(split_part(f.unit_prices, ';', item.pos::int))::numeric(10,2),
         trim(split_part(f.quantities,  ';', item.pos::int))::int
  FROM staging.flat_sales f
  CROSS JOIN LATERAL unnest(string_to_array(f.product_names, ';')) WITH ORDINALITY AS item(product, pos)
  WHERE f.org_id = target_org;
$$;

SELECT staging.to_1nf('demo');
