-- Prepare only; apply with the normal private backend role in staging before release.
BEGIN;
CREATE TABLE sales_controls (
  store_id text PRIMARY KEY,
  version integer NOT NULL CHECK (version > 0),
  controls jsonb NOT NULL CHECK (jsonb_typeof(controls) = 'object'),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE sales_controls ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON sales_controls FROM PUBLIC;
-- Supabase may have default grants for its client roles. Plain PostgreSQL tests need neither role.
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON sales_controls FROM anon; END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON sales_controls FROM authenticated; END IF;
END $$;
ALTER TABLE bookings ADD COLUMN sales_snapshot jsonb, ADD COLUMN pickup_at timestamptz;
CREATE INDEX bookings_scheduled_pickup_idx ON bookings(store_id,pickup_at)
  WHERE pickup_at IS NOT NULL AND NOT is_demo;
CREATE FUNCTION pondfish_freeze_sales_snapshot() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
 IF OLD.sales_snapshot IS NOT NULL AND
    (NEW.sales_snapshot IS DISTINCT FROM OLD.sales_snapshot OR NEW.pickup_at IS DISTINCT FROM OLD.pickup_at) THEN
   RAISE EXCEPTION 'The checkout snapshot and pickup time are immutable';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER pondfish_freeze_sales_snapshot BEFORE UPDATE OF sales_snapshot,pickup_at ON bookings
FOR EACH ROW EXECUTE FUNCTION pondfish_freeze_sales_snapshot();
COMMIT;
