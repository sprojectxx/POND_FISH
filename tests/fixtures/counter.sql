-- Minimal synthetic PostgreSQL fixture for a new, isolated test schema.
CREATE TABLE settings(id uuid DEFAULT gen_random_uuid(), key text UNIQUE, value text, updated_at timestamp);
INSERT INTO settings(key,value) VALUES ('active_store_id','pond');
CREATE TABLE workers(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text, mobile_number text, password_hash text,
  store_id text, active boolean DEFAULT true, created_at timestamp DEFAULT now(), updated_at timestamp DEFAULT now());
CREATE TABLE customers(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text, mobile_number text, area text,
  age int, created_at timestamp DEFAULT now(), updated_at timestamp DEFAULT now());
CREATE TABLE IF NOT EXISTS fish(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text, unit_price numeric, image_url text);
CREATE TABLE inventory(id uuid DEFAULT gen_random_uuid(), fish_id uuid PRIMARY KEY REFERENCES fish,
  physical_quantity numeric(12,3), reserved_quantity numeric(12,3), available_quantity numeric(12,3), updated_at timestamp);
CREATE TABLE inventory_ledger(id uuid PRIMARY KEY, fish_id uuid REFERENCES fish, batch_id uuid, change_type text,
  quantity_change numeric(12,3), resulting_qty numeric(12,3), reference_id text, created_at timestamp);
CREATE TABLE audit_logs(id uuid PRIMARY KEY, actor_type text, actor_id text, action text, entity_type text,
  entity_id text, payload text, timestamp timestamp);
CREATE TYPE "BookingStatus" AS ENUM ('CREATED','CONFIRMED','PENDING_COLLECTION','CANCELLED','COMPLETED','EXPIRED');
CREATE TYPE "PaymentMethod" AS ENUM ('CASH','RAZORPAY','SUBSCRIPTION_ONLY');
CREATE TABLE bookings(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), customer_id uuid REFERENCES customers,
  store_id text, booking_code text, is_demo boolean DEFAULT false, qr_code_data text, total_amount numeric DEFAULT 200,
  sub_credit_used numeric DEFAULT 0, razorpay_paid numeric DEFAULT 200, razorpay_order_id text,
  status "BookingStatus" DEFAULT 'CONFIRMED', expires_at timestamptz DEFAULT now()+interval '24 hours',
  created_at timestamptz DEFAULT now(),updated_at timestamp DEFAULT now());
CREATE TABLE booking_items(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), booking_id uuid REFERENCES bookings, fish_id uuid,
  quantity_kg numeric, unit_price numeric, subtotal numeric, created_at timestamp DEFAULT now());
CREATE TABLE bills(id uuid PRIMARY KEY, customer_id uuid NOT NULL REFERENCES customers, bill_number text, manual_bill_id text,
  status text, worker_id uuid REFERENCES workers, store_id text, image_url text NOT NULL, extracted_text text,
  ai_confidence_score numeric, created_at timestamp);
CREATE UNIQUE INDEX processed_receipts ON bills(upper(bill_number)) WHERE status='PROCESSED';
CREATE TABLE transactions(id uuid PRIMARY KEY, transaction_number text UNIQUE, booking_id uuid UNIQUE, bill_id uuid UNIQUE,
  customer_id uuid NOT NULL REFERENCES customers, worker_id uuid REFERENCES workers, total_bill_amount numeric,
  sub_qty_covered_kg numeric, sub_credit_used numeric, extra_amount_payable numeric, razorpay_gateway_fee numeric,
  gst_on_fee_18 numeric, final_paid_amount numeric, payment_method "PaymentMethod", status text, created_at timestamp);
CREATE TABLE transaction_items(id uuid PRIMARY KEY, transaction_id uuid REFERENCES transactions, fish_id uuid,
  quantity_kg numeric, unit_price numeric, subtotal numeric, created_at timestamp);
CREATE TABLE customer_subscriptions(id uuid PRIMARY KEY, customer_id uuid, plan_id uuid, credit_balance numeric,
  weekly_qty_used numeric, starts_at timestamp, expires_at timestamp, status text, created_at timestamp);
CREATE TABLE subscription_plans(id uuid PRIMARY KEY, title text, price numeric, credit_amount numeric,
  weekly_qty_limit_kg numeric, validity_days integer, active boolean);
CREATE TABLE notifications(id uuid PRIMARY KEY, customer_id uuid, title text, message text, type text, read boolean, created_at timestamp);
CREATE TABLE customer_devices(customer_id uuid, device_token text, updated_at timestamp);

CREATE TABLE subscription_plan_fish(plan_id uuid, fish_id uuid, enabled boolean);
CREATE TABLE subscription_usage_ledger(id uuid, subscription_id uuid, booking_id uuid, fish_id uuid, quantity_kg numeric, usage_type text, created_at timestamp);
CREATE TABLE subscription_credit_ledger(id uuid, subscription_id uuid, transaction_id uuid, booking_id uuid, type text, amount numeric, resulting_balance numeric, created_at timestamp);
