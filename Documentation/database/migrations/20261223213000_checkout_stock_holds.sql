-- Online website payment holds. Apply only after review. Existing booking and
-- checkout intent rows are unchanged. No implicit stock changes at migration.
BEGIN;
CREATE TABLE IF NOT EXISTS public.checkout_stock_holds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES public.customers(id),
  items jsonb NOT NULL CHECK (jsonb_typeof(items)='array' AND jsonb_array_length(items)>0),
  amount_paise integer NOT NULL CHECK(amount_paise>0),
  razorpay_order_id text UNIQUE,
  status text NOT NULL DEFAULT 'HELD' CHECK(status IN ('HELD','RELEASED','CONSUMED','REFUND_REQUIRED')),
  expires_at timestamptz NOT NULL,
  release_reason text,
  unpaid_checked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX IF NOT EXISTS checkout_stock_holds_active_customer ON public.checkout_stock_holds(customer_id) WHERE status='HELD';
CREATE INDEX IF NOT EXISTS checkout_stock_holds_sweep ON public.checkout_stock_holds(expires_at) WHERE status='HELD';
CREATE TABLE IF NOT EXISTS public.checkout_hold_reconciliations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  hold_id uuid NOT NULL REFERENCES public.checkout_stock_holds(id),
  razorpay_order_id text NOT NULL,
  razorpay_payment_id text NOT NULL UNIQUE,
  amount_paise integer NOT NULL CHECK(amount_paise>0),
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.checkout_stock_holds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.checkout_hold_reconciliations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.checkout_stock_holds, public.checkout_hold_reconciliations FROM PUBLIC;

DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN
    REVOKE ALL ON public.checkout_stock_holds, public.checkout_hold_reconciliations FROM anon;
  END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
    REVOKE ALL ON public.checkout_stock_holds, public.checkout_hold_reconciliations FROM authenticated;
  END IF;
END $$;

COMMIT;
