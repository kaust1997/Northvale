-- Northvale commerce + operations schema (PostgreSQL 14+).
-- Money is stored as integer cents in CAD. All automated actions are written to audit_log.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------- Owner controls ----------
CREATE TABLE IF NOT EXISTS settings (
  key         text PRIMARY KEY,
  value       jsonb NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  text NOT NULL DEFAULT 'system'
);

CREATE TABLE IF NOT EXISTS approvals (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind         text NOT NULL,              -- e.g. price_change, new_product, refund, supplier_change, limit_increase
  subject_type text,
  subject_id   text,
  summary      text NOT NULL,
  payload      jsonb NOT NULL DEFAULT '{}',
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','expired')),
  requested_by text NOT NULL,              -- agent or workflow name
  decided_by   text,
  decided_at   timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_log (
  id          bigserial PRIMARY KEY,
  at          timestamptz NOT NULL DEFAULT now(),
  actor       text NOT NULL,               -- 'owner', 'customer:<id>', 'workflow:fulfilment', 'agent:support', ...
  action      text NOT NULL,
  subject_type text,
  subject_id  text,
  detail      jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS audit_log_subject ON audit_log (subject_type, subject_id);
CREATE INDEX IF NOT EXISTS audit_log_at ON audit_log (at DESC);

CREATE TABLE IF NOT EXISTS alerts (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  severity    text NOT NULL CHECK (severity IN ('info','warning','critical')),
  kind        text NOT NULL,
  message     text NOT NULL,
  detail      jsonb NOT NULL DEFAULT '{}',
  acknowledged boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Outbound messages (email/push) are queued here and sent by the worker, so a crash never loses one.
CREATE TABLE IF NOT EXISTS outbox (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel     text NOT NULL CHECK (channel IN ('email','push')),
  recipient   text NOT NULL,
  template    text NOT NULL,
  data        jsonb NOT NULL DEFAULT '{}',
  dedupe_key  text UNIQUE,
  status      text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sent','failed','simulated')),
  attempts    int NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  sent_at     timestamptz
);

-- ---------- Catalogue ----------
CREATE TABLE IF NOT EXISTS categories (
  id          serial PRIMARY KEY,
  slug        text UNIQUE NOT NULL,
  name        text NOT NULL,
  description text NOT NULL DEFAULT '',
  approved_for_auto_listing boolean NOT NULL DEFAULT false,
  sort        int NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS suppliers (
  id            serial PRIMARY KEY,
  code          text UNIQUE NOT NULL,       -- 'sim-maple', 'cj', 'printful', ...
  name          text NOT NULL,
  adapter       text NOT NULL,              -- adapter key in src/lib/adapters/suppliers
  approved      boolean NOT NULL DEFAULT false,
  country       text NOT NULL DEFAULT 'CA',
  rating        numeric(3,2),               -- 0..5, derived from performance
  avg_processing_days numeric(4,1),
  on_time_rate  numeric(4,3),
  defect_rate   numeric(4,3),
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active','watch','suspended')),
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS products (
  id            serial PRIMARY KEY,
  slug          text UNIQUE NOT NULL,
  title         text NOT NULL,
  summary       text NOT NULL DEFAULT '',
  description   text NOT NULL DEFAULT '',
  specs         jsonb NOT NULL DEFAULT '{}',   -- only verified specs from supplier data
  images        jsonb NOT NULL DEFAULT '[]',   -- [{url, alt, source, licence}]
  category_id   int REFERENCES categories(id),
  status        text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','paused','discontinued')),
  pause_reason  text,
  is_sample     boolean NOT NULL DEFAULT false, -- demonstration product, never sold for real
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS variants (
  id            serial PRIMARY KEY,
  product_id    int NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  sku           text UNIQUE NOT NULL,
  name          text NOT NULL DEFAULT 'Default',
  price_cents   int NOT NULL CHECK (price_cents > 0),
  compare_at_cents int,                        -- only a real former price; never fabricated
  weight_g      int NOT NULL DEFAULT 500,
  available_qty int NOT NULL DEFAULT 0,        -- mirrors supplier stock (sum of approved sources)
  backorder_allowed boolean NOT NULL DEFAULT false,
  backorder_note text,
  active        boolean NOT NULL DEFAULT true
);

-- One variant can be sourced from several suppliers; exactly the same item (same supplier SKU spec).
CREATE TABLE IF NOT EXISTS supplier_offers (
  id              serial PRIMARY KEY,
  variant_id      int NOT NULL REFERENCES variants(id) ON DELETE CASCADE,
  supplier_id     int NOT NULL REFERENCES suppliers(id),
  supplier_sku    text NOT NULL,
  cost_cents      int NOT NULL,
  shipping_cents  int NOT NULL,
  ship_days_min   int NOT NULL,
  ship_days_max   int NOT NULL,
  stock_qty       int NOT NULL DEFAULT 0,
  priority        int NOT NULL DEFAULT 100,    -- lower is preferred
  identical_item  boolean NOT NULL DEFAULT true, -- false => can never be auto-substituted
  last_synced_at  timestamptz,
  UNIQUE (variant_id, supplier_id)
);

CREATE TABLE IF NOT EXISTS price_history (
  id           bigserial PRIMARY KEY,
  variant_id   int NOT NULL REFERENCES variants(id) ON DELETE CASCADE,
  old_cents    int,
  new_cents    int NOT NULL,
  reason       text NOT NULL,
  at           timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS restock_subscriptions (
  id          serial PRIMARY KEY,
  variant_id  int NOT NULL REFERENCES variants(id) ON DELETE CASCADE,
  email       text NOT NULL,
  notified_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (variant_id, email)
);

-- ---------- Customers ----------
CREATE TABLE IF NOT EXISTS customers (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email          text UNIQUE NOT NULL,
  name           text NOT NULL DEFAULT '',
  password_hash  text,                        -- scrypt; null for guest customers
  marketing_consent boolean NOT NULL DEFAULT false,  -- CASL: express consent only
  consent_at     timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash  text PRIMARY KEY,               -- sha256 of the cookie token
  customer_id uuid REFERENCES customers(id) ON DELETE CASCADE,
  is_admin    boolean NOT NULL DEFAULT false,
  expires_at  timestamptz NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS login_attempts (
  id        bigserial PRIMARY KEY,
  key       text NOT NULL,                    -- email or 'admin'
  ok        boolean NOT NULL,
  at        timestamptz NOT NULL DEFAULT now()
);

-- ---------- Orders ----------
CREATE SEQUENCE IF NOT EXISTS order_number_seq START 1001;

CREATE TABLE IF NOT EXISTS orders (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number          text UNIQUE NOT NULL DEFAULT ('NV-' || nextval('order_number_seq')),
  checkout_key    text UNIQUE NOT NULL,        -- idempotency key from the checkout form: prevents duplicate orders
  customer_id     uuid REFERENCES customers(id),
  email           text NOT NULL,
  ship_name       text NOT NULL,
  ship_line1      text NOT NULL,
  ship_line2      text NOT NULL DEFAULT '',
  ship_city       text NOT NULL,
  ship_province   text NOT NULL,
  ship_postal     text NOT NULL,
  ship_country    text NOT NULL DEFAULT 'CA',
  subtotal_cents  int NOT NULL,
  shipping_cents  int NOT NULL,
  tax_cents       int NOT NULL,
  tax_breakdown   jsonb NOT NULL DEFAULT '{}',
  total_cents     int NOT NULL,
  currency        text NOT NULL DEFAULT 'CAD',
  status          text NOT NULL DEFAULT 'pending_payment' CHECK (status IN (
                    'pending_payment','payment_failed','paid','on_hold','submitted','supplier_confirmed',
                    'shipped','delivered','completed','cancelled','refunded','partially_refunded')),
  hold_reason     text,
  fraud_score     int,
  is_test         boolean NOT NULL DEFAULT true,
  lookup_token    text NOT NULL DEFAULT encode(gen_random_bytes(12),'hex'), -- for guest order tracking
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS orders_status ON orders (status);

CREATE TABLE IF NOT EXISTS order_items (
  id            serial PRIMARY KEY,
  order_id      uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  variant_id    int NOT NULL REFERENCES variants(id),
  title         text NOT NULL,
  sku           text NOT NULL,
  qty           int NOT NULL CHECK (qty > 0),
  unit_price_cents int NOT NULL,
  unit_cost_cents  int,                       -- filled when submitted to supplier
  supplier_id   int REFERENCES suppliers(id),
  backordered   boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS payments (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id          uuid NOT NULL REFERENCES orders(id),
  provider          text NOT NULL,            -- 'simulated', 'stripe', 'paypal'
  provider_ref      text UNIQUE,              -- payment intent / capture id
  amount_cents      int NOT NULL,
  fee_cents         int NOT NULL DEFAULT 0,
  status            text NOT NULL CHECK (status IN ('pending','succeeded','failed','refunded','partially_refunded','disputed')),
  failure_reason    text,
  payout_ref        text,                     -- which payout settled it, for reconciliation
  created_at        timestamptz NOT NULL DEFAULT now()
);
-- At most one successful payment per order: duplicate charges are rejected by the database.
CREATE UNIQUE INDEX IF NOT EXISTS one_success_per_order ON payments (order_id) WHERE status IN ('succeeded','refunded','partially_refunded','disputed');

CREATE TABLE IF NOT EXISTS refunds (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id      uuid NOT NULL REFERENCES orders(id),
  payment_id    uuid NOT NULL REFERENCES payments(id),
  amount_cents  int NOT NULL CHECK (amount_cents > 0),
  reason        text NOT NULL,
  requested_by  text NOT NULL,
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','awaiting_approval','succeeded','failed')),
  provider_ref  text,
  idempotency_key text UNIQUE NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- Provider webhooks are recorded once: replays are ignored.
CREATE TABLE IF NOT EXISTS webhook_events (
  provider    text NOT NULL,
  event_id    text NOT NULL,
  type        text NOT NULL,
  payload     jsonb NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, event_id)
);

CREATE TABLE IF NOT EXISTS supplier_orders (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id        uuid NOT NULL REFERENCES orders(id),
  supplier_id     int NOT NULL REFERENCES suppliers(id),
  idempotency_key text UNIQUE NOT NULL,       -- '<order id>:<supplier id>' : never submit twice
  supplier_ref    text,
  cost_cents      int NOT NULL,
  status          text NOT NULL DEFAULT 'submitting' CHECK (status IN ('submitting','confirmed','rejected','shipped','delivered','cancelled','failed')),
  carrier         text,
  tracking_number text,
  tracking_url    text,
  eta             date,
  last_event      text,
  submitted_at    timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS order_events (
  id        bigserial PRIMARY KEY,
  order_id  uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  at        timestamptz NOT NULL DEFAULT now(),
  kind      text NOT NULL,
  message   text NOT NULL,                    -- customer-safe wording, shown on the tracking page
  internal  boolean NOT NULL DEFAULT false
);

-- ---------- Support ----------
CREATE TABLE IF NOT EXISTS tickets (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number      serial UNIQUE,
  customer_id uuid REFERENCES customers(id),
  email       text NOT NULL,
  order_id    uuid REFERENCES orders(id),
  subject     text NOT NULL,
  category    text NOT NULL DEFAULT 'general',
  status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open','waiting_customer','escalated','resolved')),
  priority    text NOT NULL DEFAULT 'normal',
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ticket_messages (
  id         bigserial PRIMARY KEY,
  ticket_id  uuid NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  author     text NOT NULL,                   -- 'customer', 'agent:support', 'owner'
  body       text NOT NULL,
  at         timestamptz NOT NULL DEFAULT now()
);

-- ---------- Spend ledger (for limits) ----------
CREATE TABLE IF NOT EXISTS spend_ledger (
  id          bigserial PRIMARY KEY,
  category    text NOT NULL CHECK (category IN ('supplier','advertising','software','refund','other')),
  amount_cents int NOT NULL,
  ref         text,
  is_test     boolean NOT NULL DEFAULT true,
  at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS spend_ledger_cat_at ON spend_ledger (category, at);

-- ---------- TEST MODE ONLY: simulated supplier back-end ----------
-- These tables stand in for a real supplier's systems so every scenario can be tested without spending money.
CREATE TABLE IF NOT EXISTS sim_supplier_catalog (
  supplier_code text NOT NULL,
  sku           text NOT NULL,
  stock         int NOT NULL,
  cost_cents    int NOT NULL,
  shipping_cents int NOT NULL,
  ship_days_min int NOT NULL DEFAULT 3,
  ship_days_max int NOT NULL DEFAULT 7,
  behaviour     text NOT NULL DEFAULT 'normal', -- normal | reject_orders | delay | lose_parcel | api_down
  PRIMARY KEY (supplier_code, sku)
);
CREATE TABLE IF NOT EXISTS sim_supplier_orders (
  ref             text PRIMARY KEY,
  supplier_code   text NOT NULL,
  idempotency_key text UNIQUE NOT NULL,
  items           jsonb NOT NULL,
  cost_cents      int NOT NULL,
  behaviour       text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);

-- ---------- Phase 2: product research ----------
ALTER TABLE categories ADD COLUMN IF NOT EXISTS research_keywords text[] NOT NULL DEFAULT '{}';
ALTER TABLE products ADD COLUMN IF NOT EXISTS source_candidate_id uuid;

CREATE TABLE IF NOT EXISTS research_runs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  started_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  sources     text[] NOT NULL DEFAULT '{}',
  found       int NOT NULL DEFAULT 0,
  recommended int NOT NULL DEFAULT 0,
  auto_listed int NOT NULL DEFAULT 0,
  rejected    int NOT NULL DEFAULT 0,
  notes       jsonb NOT NULL DEFAULT '[]'
);

-- Every product the research agent looks at, with the evidence and the score behind its recommendation.
CREATE TABLE IF NOT EXISTS product_candidates (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_code    text NOT NULL,
  supplier_product_id text NOT NULL,
  supplier_variant_id text,
  title            text NOT NULL,
  category_slug    text,
  keyword          text,
  cost_cents       int NOT NULL,
  shipping_cents   int NOT NULL,
  ship_days_min    int,
  ship_days_max    int,
  stock_qty        int NOT NULL DEFAULT 0,
  images           jsonb NOT NULL DEFAULT '[]',
  facts            jsonb NOT NULL DEFAULT '{}',   -- verified supplier data only: specs, materials, dimensions
  signals          jsonb NOT NULL DEFAULT '{}',   -- demand, competition, competitor price, reviews...
  scores           jsonb NOT NULL DEFAULT '{}',
  total_score      int NOT NULL DEFAULT 0,
  risk_flags       text[] NOT NULL DEFAULT '{}',
  suggested_price_cents int,
  status           text NOT NULL DEFAULT 'new' CHECK (status IN ('new','rejected','recommended','awaiting_approval','approved','listed','dismissed')),
  decision_reason  text,
  llm_review       jsonb,
  run_id           uuid REFERENCES research_runs(id),
  first_seen_at    timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (supplier_code, supplier_product_id)
);
CREATE INDEX IF NOT EXISTS product_candidates_status ON product_candidates (status, total_score DESC);

-- Cache for external API calls (rate-limited sources such as CJ at 1 request/second).
CREATE TABLE IF NOT EXISTS api_cache (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  expires_at timestamptz NOT NULL
);

-- TEST MODE ONLY: a simulated supplier catalogue to research from.
CREATE TABLE IF NOT EXISTS sim_market (
  product_id   text PRIMARY KEY,
  supplier_code text NOT NULL,
  title        text NOT NULL,
  keyword      text NOT NULL,
  category_slug text NOT NULL,
  cost_cents   int NOT NULL,
  shipping_cents int NOT NULL,
  ship_days_min int NOT NULL,
  ship_days_max int NOT NULL,
  stock        int NOT NULL,
  listed_count int NOT NULL,       -- how many other stores list it (competition / proven demand)
  rating       numeric(2,1),
  review_count int NOT NULL DEFAULT 0,
  competitor_price_cents int,
  trend        jsonb NOT NULL,     -- 12 monthly interest points 0..100
  facts        jsonb NOT NULL DEFAULT '{}'
);

-- ---------- Owner credentials (set once through /admin/setup) ----------
CREATE TABLE IF NOT EXISTS owner_credentials (
  id            int PRIMARY KEY DEFAULT 1 CHECK (id = 1),   -- exactly one owner
  password_hash text NOT NULL,
  totp_secret   text NOT NULL,                             -- AES-256-GCM encrypted with APP_SECRET
  active        boolean NOT NULL DEFAULT false,            -- false until the first authenticator code is confirmed
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- Research runs are queued by the dashboard or schedule and executed by the background worker.
ALTER TABLE research_runs ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'done';
ALTER TABLE research_runs ADD COLUMN IF NOT EXISTS requested_by text NOT NULL DEFAULT 'schedule';
ALTER TABLE research_runs ADD COLUMN IF NOT EXISTS error text;
ALTER TABLE research_runs ALTER COLUMN started_at DROP NOT NULL;
ALTER TABLE research_runs ADD COLUMN IF NOT EXISTS queued_at timestamptz NOT NULL DEFAULT now();
