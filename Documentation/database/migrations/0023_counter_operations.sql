-- Apply after 0022, before serving the updated staff portals.
BEGIN;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS claimed_by uuid REFERENCES workers(id);
CREATE INDEX IF NOT EXISTS bookings_claimed_by_idx ON bookings(claimed_by) WHERE claimed_by IS NOT NULL;

-- Retain the existing single-store inventory. The batch key and ledger commit together.
CREATE TABLE IF NOT EXISTS stock_deliveries (
  id uuid PRIMARY KEY,
  store_id text NOT NULL,
  actor_type text NOT NULL CHECK (actor_type IN ('ADMIN','WORKER')),
  actor_id text NOT NULL,
  request jsonb NOT NULL,
  result jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE stock_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON stock_deliveries FROM PUBLIC;
ALTER TABLE inventory_ledger
  ADD COLUMN IF NOT EXISTS delivery_id uuid REFERENCES stock_deliveries(id),
  ADD COLUMN IF NOT EXISTS actor_type text,
  ADD COLUMN IF NOT EXISTS actor_id text;
CREATE UNIQUE INDEX IF NOT EXISTS inventory_delivery_fish_idx ON inventory_ledger(delivery_id, fish_id)
  WHERE delivery_id IS NOT NULL;

-- A walk-in is a worker sale with no customer account. Receipt metadata stays on the bill.
ALTER TABLE bills
  ALTER COLUMN customer_id DROP NOT NULL,
  ALTER COLUMN image_url DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS counter_receipt jsonb;
ALTER TABLE transactions ALTER COLUMN customer_id DROP NOT NULL;
COMMIT;
