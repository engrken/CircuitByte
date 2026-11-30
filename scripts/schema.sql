CREATE TABLE IF NOT EXISTS products (
 id text PRIMARY KEY, name text NOT NULL, description text NOT NULL DEFAULT '',
 categories text[] NOT NULL, price_cents integer NOT NULL CHECK(price_cents>=0),
 stock integer CHECK(stock>=0), quantity_label text NOT NULL DEFAULT '',
 image_url text, active boolean NOT NULL DEFAULT true, version integer NOT NULL DEFAULT 1,
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS product_audit (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, product_id text NOT NULL REFERENCES products(id),
 actor text NOT NULL, reason text NOT NULL, before_data jsonb, after_data jsonb,
 created_at timestamptz NOT NULL DEFAULT now()
);


-- Additive order migration. On-hand stock remains in products.stock.
ALTER TABLE products ADD COLUMN IF NOT EXISTS reserved_stock integer NOT NULL DEFAULT 0;
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='products_reservation_check' AND conrelid='products'::regclass) THEN
  ALTER TABLE products ADD CONSTRAINT products_reservation_check CHECK(reserved_stock>=0 AND (stock IS NULL AND reserved_stock=0 OR stock IS NOT NULL AND stock>=reserved_stock));
 END IF;
END $$;
CREATE TABLE IF NOT EXISTS orders (
 id uuid PRIMARY KEY, reference text UNIQUE NOT NULL, token_hash text UNIQUE NOT NULL,
 request_hash text NOT NULL, customer_name text NOT NULL, customer_email text NOT NULL DEFAULT '', customer_user_id text,
 invoice_customer_name text NOT NULL DEFAULT '', invoice_billing_address text NOT NULL DEFAULT '', invoice_tin text NOT NULL DEFAULT '',
 contact text NOT NULL, proposed_location text NOT NULL, confirmed_location text NOT NULL DEFAULT '',
 notes text NOT NULL DEFAULT '', customer_update text NOT NULL DEFAULT '',
 items jsonb NOT NULL, total_cents bigint NOT NULL CHECK(total_cents>=0),
 status text NOT NULL DEFAULT 'Pending' CHECK(status IN ('Pending','Confirmed','Ready','Completed','Cancelled')),
 version integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS customer_email text NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS customer_user_id text;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS invoice_customer_name text NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS invoice_billing_address text NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS invoice_tin text NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS orders_created_idx ON orders(created_at DESC);
CREATE INDEX IF NOT EXISTS orders_customer_idx ON orders(customer_user_id,created_at DESC);
CREATE TABLE IF NOT EXISTS order_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, order_id uuid NOT NULL REFERENCES orders(id),
 status text NOT NULL, actor text NOT NULL, note text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS order_invoices (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 order_id uuid NOT NULL UNIQUE REFERENCES orders(id),
 invoice_number text NOT NULL UNIQUE,
 customer_name text NOT NULL,
 customer_email text NOT NULL,
 billing_address text NOT NULL,
 customer_tin text NOT NULL DEFAULT '',
 seller_name text NOT NULL DEFAULT 'CircuitByte',
 seller_address text NOT NULL DEFAULT '',
 seller_tin text NOT NULL DEFAULT '',
 items jsonb NOT NULL,
 subtotal_cents bigint NOT NULL CHECK(subtotal_cents>=0),
 notes text NOT NULL DEFAULT '',
 issued_by text NOT NULL,
 issued_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE order_invoices ADD COLUMN IF NOT EXISTS seller_name text NOT NULL DEFAULT 'CircuitByte';
ALTER TABLE order_invoices ADD COLUMN IF NOT EXISTS seller_address text NOT NULL DEFAULT '';
ALTER TABLE order_invoices ADD COLUMN IF NOT EXISTS seller_tin text NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS order_rate_limits (key text PRIMARY KEY, window_start timestamptz NOT NULL, count integer NOT NULL);


-- A customer can request a Studio invitation after a guest checkout.
-- Do not use customer phone numbers to infer email consent or create passwords.
CREATE TABLE IF NOT EXISTS studio_order_invites (
 order_id uuid PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE,
 email text NOT NULL CHECK (length(email) BETWEEN 5 AND 200),
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','sending','sent')),
 attempts integer NOT NULL DEFAULT 0,
 locked_at timestamptz,
 sent_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS studio_order_invites_pending_idx ON studio_order_invites(created_at)
 WHERE state='pending';

ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_method text NOT NULL DEFAULT 'cash'
 CHECK (payment_method IN ('cash','qrph'));
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_reference text;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_verified_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS orders_payment_reference_idx ON orders(payment_reference)
 WHERE payment_reference IS NOT NULL;

ALTER TABLE order_invoices ADD COLUMN IF NOT EXISTS email_sent_at timestamptz;
ALTER TABLE order_invoices ADD COLUMN IF NOT EXISTS email_claimed_at timestamptz;
ALTER TABLE order_invoices ADD COLUMN IF NOT EXISTS email_failed_at timestamptz;

ALTER TABLE orders ADD COLUMN IF NOT EXISTS qr_payment_opened_at timestamptz;

CREATE TABLE IF NOT EXISTS order_notifications (
 order_id uuid NOT NULL REFERENCES orders(id),
 kind text NOT NULL CHECK(kind IN ('customer','shop','payment_review')),
 recipient text NOT NULL,
 claimed_at timestamptz,
 sent_at timestamptz,
 failed_at timestamptz,
 PRIMARY KEY(order_id,kind)
);

ALTER TABLE orders ADD COLUMN IF NOT EXISTS fulfillment_method text NOT NULL DEFAULT 'meetup'
 CHECK (fulfillment_method IN ('meetup','maxim','lbc'));
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_fulfillment_method_check;
ALTER TABLE orders ADD CONSTRAINT orders_fulfillment_method_check CHECK (fulfillment_method IN ('meetup','maxim','lbc'));
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_fee_acknowledged_at timestamptz;

ALTER TABLE orders ADD COLUMN IF NOT EXISTS deleted_at timestamptz
 CHECK (deleted_at IS NULL OR status='Cancelled');

CREATE TABLE IF NOT EXISTS shop_promotions (
 id uuid PRIMARY KEY,
 code text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9][A-Z0-9_-]{2,31}$'),
 kind text NOT NULL CHECK (kind IN ('percent','fixed','maxim','bundle')),
 rules jsonb NOT NULL CHECK (jsonb_typeof(rules)='object'),
 expires_at timestamptz NOT NULL,
 enabled boolean NOT NULL DEFAULT true,
 version integer NOT NULL DEFAULT 1,
 updated_by text NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS promotion jsonb;
ALTER TABLE order_invoices ADD COLUMN IF NOT EXISTS promotion jsonb;


-- Separate counted inventory for every Dupont connector/length SKU.
CREATE TABLE IF NOT EXISTS product_variant_inventory (
 product_id text NOT NULL REFERENCES products(id) ON DELETE CASCADE,
 connector_type text NOT NULL CHECK(connector_type IN ('M-M','F-M','F-F')),
 wire_length_cm integer NOT NULL CHECK(wire_length_cm IN (10,20,30)),
 stock integer CHECK(stock IS NULL OR stock>=0),
 reserved_stock integer NOT NULL DEFAULT 0,
 version integer NOT NULL DEFAULT 1,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(product_id,connector_type,wire_length_cm),
 CONSTRAINT product_variant_reservation_check CHECK(
  reserved_stock>=0 AND ((stock IS NULL AND reserved_stock=0) OR (stock IS NOT NULL AND stock>=reserved_stock))
 )
);

-- Each Dupont connector/length combination has its own price.
CREATE TABLE IF NOT EXISTS product_variant_prices (
 product_id text NOT NULL REFERENCES products(id) ON DELETE CASCADE,
 connector_type text NOT NULL CHECK(connector_type IN ('M-M','F-M','F-F')),
 wire_length_cm integer NOT NULL CHECK(wire_length_cm IN (10,20,30)),
 price_cents integer NOT NULL CHECK(price_cents>=0),
 version integer NOT NULL DEFAULT 1,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(product_id,connector_type,wire_length_cm)
);
-- Upgrade the previous connector-only price table without losing any configured amounts:
-- each old connector price becomes the initial price for all three lengths of that connector.
ALTER TABLE product_variant_prices ADD COLUMN IF NOT EXISTS wire_length_cm integer;
ALTER TABLE product_variant_prices DROP CONSTRAINT IF EXISTS product_variant_prices_pkey;
INSERT INTO product_variant_prices(product_id,connector_type,wire_length_cm,price_cents,version,updated_at)
 SELECT p.product_id,p.connector_type,l.wire_length_cm,p.price_cents,p.version,p.updated_at
 FROM product_variant_prices p CROSS JOIN (VALUES (10),(20),(30)) AS l(wire_length_cm)
 WHERE p.wire_length_cm IS NULL
 ON CONFLICT(product_id,connector_type,wire_length_cm) DO NOTHING;
DELETE FROM product_variant_prices WHERE wire_length_cm IS NULL;
ALTER TABLE product_variant_prices ALTER COLUMN wire_length_cm SET NOT NULL;
ALTER TABLE product_variant_prices ADD CONSTRAINT product_variant_prices_pkey PRIMARY KEY(product_id,connector_type,wire_length_cm);
DO $ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conname='product_variant_prices_length_check' AND conrelid='product_variant_prices'::regclass) THEN
  ALTER TABLE product_variant_prices ADD CONSTRAINT product_variant_prices_length_check CHECK(wire_length_cm IN (10,20,30));
 END IF;
END $;

ALTER TABLE orders ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'online';
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='orders_source_check' AND conrelid='orders'::regclass) THEN
  ALTER TABLE orders ADD CONSTRAINT orders_source_check CHECK(source IN ('online','manual'));
 END IF;
END $$;
