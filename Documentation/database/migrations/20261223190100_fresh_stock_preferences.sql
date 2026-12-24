-- Consent only. No delivery channel, token, outbox, trigger, or notification is created.
BEGIN;
CREATE TABLE IF NOT EXISTS customer_fresh_stock_opt_ins (
  customer_id uuid PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,
  opted_in_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE customer_fresh_stock_opt_ins ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON customer_fresh_stock_opt_ins FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON customer_fresh_stock_opt_ins FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON customer_fresh_stock_opt_ins FROM authenticated;
  END IF;
END $$;
COMMIT;
