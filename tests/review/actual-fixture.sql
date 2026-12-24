-- Isolated website review ONLY. Never run against an existing database, even on localhost.
-- Load counter.sql first in a fresh, identity-verified cluster. No external endpoints or real identities.
BEGIN;
DO $guard$ BEGIN
  IF current_setting('pondfish.fixture',true) IS DISTINCT FROM 'local-review'
    OR inet_server_addr() IS NULL OR NOT (inet_server_addr() <<= inet '127.0.0.0/8' OR inet_server_addr() = inet '::1') THEN
    RAISE EXCEPTION 'Requires a disposable, explicitly marked loopback review cluster';
  END IF;
END $guard$;
DO $check$ BEGIN
 IF to_regclass('public.fish') IS NULL OR EXISTS(SELECT FROM fish) OR EXISTS(SELECT FROM bookings) OR EXISTS(SELECT FROM customers)
   OR to_regclass('public.admins') IS NOT NULL OR to_regclass('public.sales_controls') IS NOT NULL THEN
   RAISE EXCEPTION 'Expected the empty counter.sql baseline on the fresh review cluster';
 END IF;
END $check$;
-- Required for actual versioned auth migrations. These cannot authenticate to the cluster.
DO $roles$ BEGIN
 IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
 IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
END $roles$;
CREATE TABLE admins(id uuid PRIMARY KEY, name text NOT NULL, email text NOT NULL UNIQUE, password_hash text NOT NULL,
 is_super_admin boolean NOT NULL DEFAULT false, created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now());
CREATE UNIQUE INDEX review_customer_mobile ON customers(mobile_number);
CREATE TABLE categories(id uuid PRIMARY KEY, name text NOT NULL,slug text UNIQUE NOT NULL,display_order int DEFAULT 0,active boolean DEFAULT true,
 created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now());
ALTER TABLE fish ADD category_id uuid REFERENCES categories,ADD description text,ADD freshness_state text DEFAULT 'GREEN',
 ADD created_at timestamptz DEFAULT now(),ADD updated_at timestamptz DEFAULT now(),ADD online_bookable boolean DEFAULT true,ADD physical_available boolean DEFAULT true;
ALTER TABLE subscription_plans ADD created_at timestamptz DEFAULT now(), ADD updated_at timestamptz DEFAULT now();
CREATE TABLE discounts(id uuid PRIMARY KEY,fish_id uuid REFERENCES fish,discount_code text,discount_percent numeric,flat_discount_amount numeric,
 starts_at timestamptz,expires_at timestamptz,active boolean NOT NULL DEFAULT true,created_at timestamptz DEFAULT now());
CREATE TABLE customer_cart_items(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),customer_id uuid REFERENCES customers,fish_id uuid REFERENCES fish,
 quantity_kg numeric NOT NULL, created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now(),UNIQUE(customer_id,fish_id));
CREATE TYPE "AuditActorType" AS ENUM ('ADMIN','SYSTEM','CUSTOMER','WORKER');
CREATE TYPE "InventoryChangeType" AS ENUM ('BOOKING_RESERVATION','BOOKING_RELEASE','SALE','ADDITION','ADJUSTMENT');
CREATE TYPE "BillStatus" AS ENUM ('UPLOADED','PENDING','PROCESSED','REJECTED');
CREATE TYPE "CreditLedgerType" AS ENUM ('PURCHASE','DEDUCTION','REFUND','RESTORE');
CREATE TABLE payments(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),booking_id uuid REFERENCES bookings,transaction_id uuid REFERENCES transactions,
 customer_id uuid REFERENCES customers,subscription_id uuid REFERENCES customer_subscriptions,razorpay_order_id text,razorpay_payment_id text,
 amount numeric,method text,status text,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now());
CREATE TABLE inventory_batches(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),fish_id uuid REFERENCES fish,batch_code text,physical_qty numeric,
 reserved_qty numeric DEFAULT 0,available_qty numeric DEFAULT 0,arrived_at timestamptz,received_at timestamptz,expiry_at timestamptz,created_at timestamptz DEFAULT now());
CREATE TABLE notification_deliveries(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),notification_id uuid REFERENCES notifications,channel text,status text,
 provider_message_id text,sent_at timestamptz,delivered_at timestamptz,failed_at timestamptz,error_message text,created_at timestamptz DEFAULT now());
-- Empty existing subsystem, sufficient for public homepage, admin dashboard and order alert queries. No delivery or GPS integration.
CREATE TABLE gps_journeys(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),truck_number text,driver_name text,status text,published_to_customer boolean DEFAULT false,
 started_at timestamptz,ended_at timestamptz,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now(),origin jsonb,destination jsonb,
 fish_manifest jsonb DEFAULT '[]'::jsonb,customer_tracking_closed_at timestamptz);
CREATE TABLE gps_positions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),journey_id uuid REFERENCES gps_journeys,latitude numeric,longitude numeric,
 speed numeric,heading numeric,recorded_at timestamptz DEFAULT now());
COMMIT;
