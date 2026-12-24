-- Requires website sales controls migration. Fail closed for old worker servers.
-- Additive only: historical bookings and online-paid completion are unchanged.
BEGIN;
CREATE FUNCTION public.pondfish_guard_pickup_collection() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog SET extra_float_digits = 3 AS $$
DECLARE
  due numeric;
  total numeric;
  credit numeric;
  max_safe_paise constant numeric := 9007199254740991;
  receipt uuid;
  tender text;
BEGIN
  IF NEW.sales_snapshot->>'tender' IS DISTINCT FROM 'PAY_AT_PICKUP' THEN RETURN NEW; END IF;
  IF NEW.razorpay_paid::text::numeric IS DISTINCT FROM 0::numeric THEN
    RAISE EXCEPTION 'Pay-at-pickup is not online-paid';
  END IF;
  IF NEW.status::text <> 'COMPLETED' OR OLD.status::text = 'COMPLETED' THEN RETURN NEW; END IF;
  IF OLD.status::text <> 'PENDING_COLLECTION' OR NEW.claimed_by IS NULL OR NEW.claimed_by IS DISTINCT FROM OLD.claimed_by THEN
    RAISE EXCEPTION 'Unassigned or unprepared pickup cannot be completed';
  END IF;
  IF jsonb_typeof(NEW.sales_snapshot->'balanceDue') IS DISTINCT FROM 'number' THEN
    RAISE EXCEPTION 'Invalid pickup balance';
  END IF;
  due := (NEW.sales_snapshot->>'balanceDue')::numeric;
  -- Production money columns are float8. Convert each stored value separately,
  -- using the round-trip decimal text (extra_float_digits above), BEFORE arithmetic.
  -- A direct float8 -> numeric cast can hide representable sub-paise data.
  total := NEW.total_amount::text::numeric;
  credit := NEW.sub_credit_used::text::numeric;
  -- Reject absent, negative, nonfinite, out-of-range or fractional-paise amounts.
  -- This validates rather than rounding; no altered amount can become payable.
  IF due IS NULL OR total IS NULL OR credit IS NULL
    OR NOT (due*100 BETWEEN 0 AND max_safe_paise)
    OR NOT (total*100 BETWEEN 0 AND max_safe_paise)
    OR NOT (credit*100 BETWEEN 0 AND max_safe_paise)
    OR due*100 <> trunc(due*100)
    OR total*100 <> trunc(total*100)
    OR credit*100 <> trunc(credit*100)
    OR due*100 <> total*100-credit*100 THEN
    RAISE EXCEPTION 'Invalid pickup balance';
  END IF;
  tender := CASE WHEN due=0 AND credit>0 THEN 'SUBSCRIPTION_ONLY' ELSE 'CASH' END;

  -- Lock/owner checks are also enforced in the application transaction.
  IF NOT EXISTS (SELECT 1 FROM public.workers w
        WHERE w.id=NEW.claimed_by AND w.active AND w.store_id=NEW.store_id) THEN
    RAISE EXCEPTION 'Pickup worker is not active at this store';
  END IF;
  IF (SELECT count(*) FROM public.transactions t WHERE t.booking_id=NEW.id) <> 1 THEN
    RAISE EXCEPTION 'Exactly one pickup collection transaction is required';
  END IF;
  SELECT t.id INTO receipt FROM public.transactions t
    WHERE t.booking_id=NEW.id AND t.customer_id=NEW.customer_id AND t.worker_id=NEW.claimed_by AND
      t.bill_id IS NULL AND t.status::text='COMPLETED' AND
      t.total_bill_amount::text::numeric=total AND t.sub_credit_used::text::numeric=credit AND
      t.extra_amount_payable::text::numeric=due AND t.final_paid_amount::text::numeric=due AND t.payment_method::text=tender AND
      t.razorpay_gateway_fee::text::numeric=0 AND t.gst_on_fee_18::text::numeric=0;
  IF receipt IS NULL THEN RAISE EXCEPTION 'Correct pickup collection receipt is required'; END IF;
  -- Cash is recorded in the transaction ledger (as for POS), not as a made-up online payment.
  -- This explicit confirmation marker is in the same transaction, BEFORE completion.
  -- Legacy workers do not write it, including when a booking has nothing further to collect.
  IF NOT EXISTS (SELECT 1 FROM public.audit_logs a
    WHERE a.actor_type::text='WORKER' AND a.actor_id::text=NEW.claimed_by::text
      AND a.entity_type::text='BOOKING' AND a.entity_id::text=NEW.id::text
      AND a.action::text='BOOKING_PICKUP_COLLECTION_CONFIRMED'
      AND (a.payload::jsonb)->>'transactionId'=receipt::text
      AND (a.payload::jsonb)->>'method'='CASH'
      AND (a.payload::jsonb)->'amountReceived'=to_jsonb(due)) THEN
    RAISE EXCEPTION 'Explicit pickup cash collection confirmation is required';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pondfish_guard_pickup_collection BEFORE UPDATE ON public.bookings
FOR EACH ROW EXECUTE FUNCTION public.pondfish_guard_pickup_collection();
COMMIT;
